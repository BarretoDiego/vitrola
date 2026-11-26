package catalog

import (
	"bytes"
	"compress/gzip"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"
)

const immutable = "public, max-age=31536000, immutable"

type server struct {
	suite            http.Handler
	staticDir        string
	dataDir          string
	authUser         [32]byte
	authPass         [32]byte
	passwordRequired bool
	podcasts         *podcasts
	state            *catalogState
	tracks           *tracksStore
	playlists        *playlistsStore
	playback         *playback
	scan             *scanner
	catalog          *catalogDocument
	previews         *previews
	jobs             *jobList
	lidarr           *lidarr
	pairing          *pairing
	transfers        *transfers
	covers           *coverService
}

func newServer(appDir, dataDir, musicDir, user, pass string, requireAuth bool) *server {
	transport := http.DefaultTransport.(*http.Transport).Clone()
	transport.ResponseHeaderTimeout = 30 * time.Second
	nd := &navidrome{user: user, pass: pass, client: &http.Client{Transport: transport}}
	tracks := newTracksStore(appDir, dataDir, nd)
	state := newCatalogState(dataDir)
	scan := newScanner(appDir, dataDir, musicDir, nd)
	jobs := &jobList{}
	s := &server{
		staticDir:        filepath.Join(appDir, "static"),
		dataDir:          dataDir,
		authUser:         sha256.Sum256([]byte(user)),
		authPass:         sha256.Sum256([]byte(pass)),
		passwordRequired: requireAuth && pass != "",
		state:            state,
		tracks:           tracks,
		playlists:        newPlaylistsStore(appDir, dataDir, tracks),
		playback:         newPlayback(musicDir, dataDir, nd),
		scan:             scan,
		catalog:          newCatalogDocument(scan, state, tracks, jobs),
		jobs:             jobs,
		pairing:          newPairing(dataDir),
		transfers:        &transfers{scan: scan, state: state, jobs: jobs, client: publicClient()},
		lidarr:           &lidarr{catalogPath: tracks.catalogPath, client: &http.Client{Transport: transport}, state: state, jobs: jobs},
		previews:         &previews{catalogPath: tracks.catalogPath, cachePath: filepath.Join(dataDir, "metadata_cache.json"), client: &http.Client{Transport: transport}},
		podcasts:         newPodcasts(dataDir, musicDir),
	}
	s.covers = &coverService{server: s, client: publicClient(), slots: make(chan struct{}, 3)}
	return s
}

func (s *server) authorized(r *http.Request) bool {
	if !s.passwordRequired {
		return true
	}
	user, pass, ok := r.BasicAuth()
	if !ok || !strings.HasPrefix(r.Header.Get("Authorization"), "Basic ") {
		return false
	}
	providedUser := sha256.Sum256([]byte(user))
	providedPass := sha256.Sum256([]byte(pass))
	return subtle.ConstantTimeCompare(s.authUser[:], providedUser[:])&
		subtle.ConstantTimeCompare(s.authPass[:], providedPass[:]) == 1
}

func gzipBytes(data []byte) []byte {
	var compressed bytes.Buffer
	out := gzip.NewWriter(&compressed)
	_, _ = out.Write(data)
	_ = out.Close()
	return compressed.Bytes()
}

func makeETag(parts ...any) string {
	hash := sha256.New()
	for _, part := range parts {
		fmt.Fprintf(hash, "%v|", part)
	}
	return fmt.Sprintf(`W/"%x"`, hash.Sum(nil)[:10])
}

func hasETag(header, etag string) bool {
	for _, tag := range strings.Split(header, ",") {
		candidate := strings.TrimSpace(tag)
		if candidate == "*" || strings.TrimPrefix(candidate, "W/") == strings.TrimPrefix(etag, "W/") {
			return true
		}
	}
	return false
}

func respond(w http.ResponseWriter, r *http.Request, status int, body []byte, contentType, cache, etag string, compress bool) {
	headers := w.Header()
	headers.Set("Cache-Control", cache)
	if etag != "" {
		headers.Set("ETag", etag)
	}
	if compress {
		headers.Set("Vary", "Accept-Encoding")
	}
	if status == http.StatusOK && etag != "" && hasETag(r.Header.Get("If-None-Match"), etag) {
		w.WriteHeader(http.StatusNotModified)
		return
	}
	if compress && len(body) > 1400 && strings.Contains(strings.ToLower(r.Header.Get("Accept-Encoding")), "gzip") {
		body = gzipBytes(body)
		headers.Set("Content-Encoding", "gzip")
	}
	headers.Set("Content-Type", contentType)
	headers.Set("Content-Length", strconv.Itoa(len(body)))
	w.WriteHeader(status)
	if r.Method != http.MethodHead {
		_, _ = w.Write(body)
	}
}

func sendJSON(w http.ResponseWriter, r *http.Request, status int, payload object) {
	var buf bytes.Buffer
	out := json.NewEncoder(&buf)
	out.SetEscapeHTML(false)
	if err := out.Encode(payload); err != nil {
		http.Error(w, "internal error", http.StatusInternalServerError)
		return
	}
	body := bytes.TrimSuffix(buf.Bytes(), []byte("\n"))
	var etag string
	cache := "no-store"
	if status == http.StatusOK && (r.Method == http.MethodGet || r.Method == http.MethodHead) {
		etag = makeETag("json", string(body))
		cache = "private, no-cache"
	}
	respond(w, r, status, body, "application/json; charset=utf-8", cache, etag, len(body) > 1400)
}

func sendEmpty(w http.ResponseWriter, status int, cache string) {
	w.Header().Set("Cache-Control", cache)
	w.Header().Set("Content-Length", "0")
	w.WriteHeader(status)
}

func sendAsset(w http.ResponseWriter, r *http.Request, filename, contentType, cache string) {
	file, err := os.Open(filename)
	if err != nil {
		sendEmpty(w, http.StatusNotFound, "public, max-age=120")
		return
	}
	defer file.Close()
	info, err := file.Stat()
	if err != nil || !info.Mode().IsRegular() {
		sendEmpty(w, http.StatusNotFound, "public, max-age=120")
		return
	}
	etag := makeETag("file", info.ModTime().UnixNano(), info.Size())
	compress := info.Size() > 1400 && (strings.HasPrefix(contentType, "text/") ||
		strings.Contains(contentType, "javascript") || strings.Contains(contentType, "json") || strings.Contains(contentType, "svg"))
	if hasETag(r.Header.Get("If-None-Match"), etag) {
		respond(w, r, http.StatusOK, nil, contentType, cache, etag, compress)
		return
	}
	if compress && strings.Contains(strings.ToLower(r.Header.Get("Accept-Encoding")), "gzip") {
		body, err := io.ReadAll(file)
		if err != nil {
			sendEmpty(w, http.StatusNotFound, "public, max-age=120")
			return
		}
		respond(w, r, http.StatusOK, body, contentType, cache, etag, true)
		return
	}
	w.Header().Set("ETag", etag)
	w.Header().Set("Cache-Control", cache)
	w.Header().Set("Content-Type", contentType)
	w.Header().Set("Content-Length", strconv.FormatInt(info.Size(), 10))
	if compress {
		w.Header().Set("Vary", "Accept-Encoding")
	}
	w.WriteHeader(http.StatusOK)
	if r.Method != http.MethodHead {
		_, _ = io.Copy(w, file)
	}
}

var staticAssets = map[string]string{
	"/index.html":           "text/html; charset=utf-8",
	"/styles.css":           "text/css; charset=utf-8",
	"/app.js":               "application/javascript; charset=utf-8",
	"/offline.js":           "application/javascript; charset=utf-8",
	"/sw.js":                "application/javascript; charset=utf-8",
	"/manifest.webmanifest": "application/manifest+json; charset=utf-8",
	"/favicon.ico":          "image/x-icon",
}
var icons = regexp.MustCompile(`^/icons/discoteca-(180|192|512|maskable)\.png$`)
var scenes = regexp.MustCompile(`^/scenery/(horizonte|aurora|atlantico|metropole|jardim|cobre|sintonia|orbita)\.(svg|png)$`)
var radioCovers = regexp.MustCompile(`^/radio-covers/[a-z0-9-]+\.jpg$`)
var safeCoverChars = regexp.MustCompile(`[^A-Za-z0-9._\- ()\[\]]+`)

func assetType(resource string) string {
	if contentType := staticAssets[resource]; contentType != "" {
		return contentType
	}
	if icons.MatchString(resource) || (scenes.MatchString(resource) && strings.HasSuffix(resource, ".png")) {
		return "image/png"
	}
	if scenes.MatchString(resource) {
		return "image/svg+xml"
	}
	return ""
}

func (s *server) asset(w http.ResponseWriter, r *http.Request) bool {
	resource := r.URL.Path
	if resource == "/" {
		resource = "/index.html"
	}
	if typ := assetType(resource); typ != "" {
		cache := "no-cache"
		if r.URL.Query().Get("v") != "" && resource != "/index.html" && resource != "/sw.js" && resource != "/manifest.webmanifest" {
			cache = immutable
		}
		sendAsset(w, r, filepath.Join(s.staticDir, strings.TrimPrefix(resource, "/")), typ, cache)
		return true
	}
	if r.Method == http.MethodGet && radioCovers.MatchString(resource) {
		sendAsset(w, r, filepath.Join(s.staticDir, strings.TrimPrefix(resource, "/")), "image/jpeg", "public, max-age=604800")
		return true
	}
	if r.Method == http.MethodGet && strings.HasPrefix(resource, "/covers/") {
		name := strings.Trim(safeCoverChars.ReplaceAllString(path.Base(resource), "_"), " .")
		name = name[:min(len(name), 120)]
		if name == "" {
			name = "x.jpg"
		}
		filename := s.thumbnail("covers", filepath.Join(s.dataDir, "covers", name), r.URL.Query().Get("w"))
		cache := "public, max-age=86400"
		if r.URL.Query().Get("v") != "" {
			cache = immutable
		}
		sendAsset(w, r, filename, "image/jpeg", cache)
		return true
	}
	return false
}

func (s *server) thumbnail(kind, original, width string) string {
	target, err := strconv.ParseUint(width, 10, 16)
	if err != nil {
		return original
	}
	for _, next := range []uint64{192, 384, 640} {
		if next >= target {
			thumb := filepath.Join(s.dataDir, "thumbs", strconv.FormatUint(next, 10), kind, filepath.Base(original))
			origInfo, err1 := os.Stat(original)
			thumbInfo, err2 := os.Stat(thumb)
			if err1 == nil && err2 == nil && thumbInfo.Mode().IsRegular() && !thumbInfo.ModTime().Before(origInfo.ModTime()) {
				return thumb
			}
			break
		}
	}
	return original
}

func (s *server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if s.suite != nil {
		s.suite.ServeHTTP(w, r)
		return
	}
	s.serveCatalog(w, r)
}

func (s *server) serveCatalog(w http.ResponseWriter, r *http.Request) {
	if s.pairing.serve(w, r) {
		return
	}
	if r.Method == http.MethodGet && r.URL.Path == "/healthz" {
		sendJSON(w, r, http.StatusOK, object{"ok": true})
		return
	}
	if !s.authorized(r) {
		w.Header().Set("WWW-Authenticate", `Basic realm="Discoteca do Homelab"`)
		w.Header().Set("Content-Length", "0")
		w.WriteHeader(http.StatusUnauthorized)
		return
	}
	if r.Method == http.MethodGet || r.Method == http.MethodHead {
		if s.asset(w, r) {
			return
		}
		switch {
		case strings.HasPrefix(r.URL.Path, podcastAudioPrefix):
			s.podcasts.serveAudio(w, r)
			return
		case strings.HasPrefix(r.URL.Path, libraryAudioPrefix):
			s.playback.serveLibrary(w, r)
			return
		case strings.HasPrefix(r.URL.Path, libraryStreamPrefix):
			s.playback.serveStream(w, r)
			return
		}
	}
	if r.Method == http.MethodHead {
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.Header().Set("Content-Length", "0")
		w.WriteHeader(http.StatusOK)
		return
	}
	switch r.Method + " " + r.URL.Path {
	case "GET /api/health":
		sendJSON(w, r, http.StatusOK, object{"ok": true})
	case "GET /api/album-cover":
		s.covers.serveAlbum(w, r)
	case "POST /api/enrich":
		s.covers.serveEnrich(w, r)
	case "GET /api/jobs":
		jobs, _ := s.jobs.snapshot()
		sendJSON(w, r, http.StatusOK, object{"jobs": jobs, "importLog": logTail(filepath.Join(s.scan.inboxDir, ".import-status.log"), 3500)})
	case "POST /api/upload":
		s.transfers.upload(w, r)
	case "POST /api/direct":
		s.transfers.enqueue(w, r)
	case "POST /api/trigger-import":
		s.transfers.serveTrigger(w, r)
	case "POST /api/lidarr/sync":
		s.lidarr.serve(w, r)
	case "GET /api/radios":
		sendJSON(w, r, http.StatusOK, object{"radios": s.tracks.navidrome.radios(r.Context())})
	case "GET /api/preview":
		s.previews.serve(w, r)
	case "GET /api/storage":
		sendJSON(w, r, http.StatusOK, s.scan.storage())
	case "GET /api/catalog":
		s.catalog.serve(w, r)
	case "POST /api/scan":
		result := s.scan.run(r.Context())
		sendJSON(w, r, http.StatusOK, object{"ok": true, "scan": result.Scan})
	case "GET /api/tracks":
		page, err := s.tracks.page(r.Context(), r.URL.Query())
		switch {
		case errors.Is(err, errInvalidTrackFilters):
			sendJSON(w, r, http.StatusBadRequest, object{"error": "Filtros inválidos"})
		case err != nil:
			sendJSON(w, r, http.StatusServiceUnavailable, object{"error": "Biblioteca de músicas indisponível"})
		default:
			sendJSON(w, r, http.StatusOK, page)
		}
	case "GET /api/playlists", "POST /api/playlists":
		s.playlists.serve(w, r)
	case "GET /api/podcasts":
		catalog, err := s.podcasts.catalog()
		if err != nil {
			sendJSON(w, r, http.StatusServiceUnavailable, object{"error": "Catálogo de podcasts indisponível."})
			return
		}
		sendJSON(w, r, http.StatusOK, catalog)
	case "POST /api/podcasts/download":
		s.podcasts.serveEnqueue(w, r)
	case "POST /api/item/state", "POST /api/album/state", "POST /api/items/bulk-select":
		s.state.serve(w, r)
	default:
		sendJSON(w, r, http.StatusNotFound, object{"error": "not found"})
	}
}

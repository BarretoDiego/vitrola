package catalog

import (
	"context"
	"crypto/rand"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

const libraryAudioPrefix = "/api/music/audio/"
const libraryStreamPrefix = "/api/music/stream/"

var libraryAudioTypes = map[string]string{
	".flac": "audio/flac", ".alac": "audio/mp4", ".wav": "audio/wav", ".aiff": "audio/aiff",
	".mp3": "audio/mpeg", ".m4a": "audio/mp4", ".ogg": "audio/ogg", ".opus": "audio/ogg",
}

type transcodeFormat struct{ suffix, mediaType string }

var transcodeFormats = map[string]transcodeFormat{
	"opus": {".ogg", "audio/ogg"},
	"mp3":  {".mp3", "audio/mpeg"},
	"aac":  {".aac", "audio/aac"},
}

type savedSongPath struct {
	path    string
	expires time.Time
}

type playback struct {
	navidrome      *navidrome
	musicDir       string
	cacheDir       string
	cacheLimit     int64
	mu             sync.Mutex
	songs          map[string]savedSongPath
	transcodes     map[string]*transcode
	transcodeSlots chan struct{}
}

func newPlayback(music, data string, nd *navidrome) *playback {
	return &playback{
		navidrome: nd, musicDir: music, cacheDir: filepath.Join(data, "stream-cache"), cacheLimit: 2 << 30,
		songs: make(map[string]savedSongPath), transcodes: make(map[string]*transcode),
		transcodeSlots: make(chan struct{}, 2),
	}
}

func (p *playback) songPath(ctx context.Context, id string, reload bool) (string, error) {
	p.mu.Lock()
	cached := p.songs[id]
	p.mu.Unlock()
	if !reload && time.Now().Before(cached.expires) {
		return cached.path, nil
	}
	ctx, cancel := context.WithTimeout(ctx, 8*time.Second)
	defer cancel()
	var response struct {
		Response struct{ Song object } `json:"subsonic-response"`
	}
	if err := p.navidrome.query(ctx, "getSong", url.Values{"id": {id}}, &response); err != nil {
		return "", err
	}
	song := response.Response.Song
	raw, valid := song["path"].(string)
	if song["id"] != id || truthy(song["isVideo"]) || !valid || raw == "" {
		return "", nil
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	if len(p.songs) > 20000 {
		clear(p.songs)
	}
	p.songs[id] = savedSongPath{path: raw, expires: time.Now().Add(6 * time.Hour)}
	return raw, nil
}

func lookupMusic(root, raw string) (string, string, bool) {
	raw = strings.TrimPrefix(raw, "/music/")
	for _, part := range strings.Split(raw, "/") {
		if part == ".." {
			return "", "", false
		}
	}
	if !filepath.IsLocal(raw) || raw == "." || raw == "" {
		return "", "", false
	}
	mime := libraryAudioTypes[strings.ToLower(filepath.Ext(raw))]
	if mime == "" {
		return "", "", false
	}
	root, err := filepath.EvalSymlinks(root)
	if err != nil {
		return "", "", false
	}
	result, err := filepath.EvalSymlinks(filepath.Join(root, raw))
	if err == nil {
		raw, err = filepath.Rel(root, result)
		if err != nil || !filepath.IsLocal(raw) {
			return "", "", false
		}
	} else if !os.IsNotExist(err) {
		return "", "", false
	}
	top, _, _ := strings.Cut(raw, string(filepath.Separator))
	if strings.EqualFold(top, "podcasts") || strings.EqualFold(top, "playlists") {
		return "", "", false
	}
	if mime = libraryAudioTypes[strings.ToLower(filepath.Ext(raw))]; mime == "" {
		return "", "", false
	}
	return raw, mime, true
}

func (p *playback) serveLibrary(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimPrefix(r.URL.Path, libraryAudioPrefix)
	if !navidromeSongID.MatchString(id) || p.navidrome.pass == "" {
		http.NotFound(w, r)
		return
	}
	for tries := 0; tries < 2; tries++ {
		raw, err := p.songPath(r.Context(), id, tries > 0)
		if err != nil {
			http.Error(w, "Service Unavailable", http.StatusServiceUnavailable)
			return
		}
		filename, mime, valid := lookupMusic(p.musicDir, raw)
		if !valid {
			http.NotFound(w, r)
			return
		}
		root, err := os.OpenRoot(p.musicDir)
		if err != nil {
			break
		}
		file, err := root.Open(filename)
		_ = root.Close()
		if err == nil {
			defer file.Close()
			audioContent(w, r, file, mime)
			return
		}
	}
	p.serveRaw(w, r, id)
}

func (n *navidrome) stream(ctx context.Context, id, format string, rate int, requestRange string) (*http.Response, error) {
	parameters := url.Values{
		"id": {id}, "format": {format}, "estimateContentLength": {"true"},
		"u": {n.user}, "p": {fmt.Sprintf("enc:%x", n.pass)}, "v": {"1.16.1"},
		"c": {"HomelabDiscoteca"}, "f": {"json"},
	}
	if rate > 0 {
		parameters.Set("maxBitRate", strconv.Itoa(rate))
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, strings.TrimRight(n.base, "/")+"/rest/stream.view?"+parameters.Encode(), nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", "HomelabDiscoteca/1.0")
	if matches := audioRange.FindStringSubmatch(requestRange); len(matches) == 3 && (matches[1] != "" || matches[2] != "") {
		req.Header.Set("Range", requestRange)
	}
	return n.client.Do(req)
}

func upstreamError(contentType string) bool {
	return strings.HasPrefix(contentType, "application/json") || strings.HasPrefix(contentType, "text/") || strings.HasPrefix(contentType, "application/xml")
}

func (p *playback) serveRaw(w http.ResponseWriter, r *http.Request, id string) {
	if p.navidrome.pass == "" {
		http.Error(w, "Service Unavailable", http.StatusServiceUnavailable)
		return
	}
	res, err := p.navidrome.stream(r.Context(), id, "raw", 0, r.Header.Get("Range"))
	if err != nil {
		http.Error(w, "Bad Gateway", http.StatusBadGateway)
		return
	}
	defer res.Body.Close()
	switch {
	case res.StatusCode == http.StatusRequestedRangeNotSatisfiable:
		http.Error(w, "Requested Range Not Satisfiable", http.StatusRequestedRangeNotSatisfiable)
	case res.StatusCode != http.StatusOK && res.StatusCode != http.StatusPartialContent:
		http.Error(w, "Bad Gateway", http.StatusBadGateway)
	case upstreamError(res.Header.Get("Content-Type")):
		http.NotFound(w, r)
	default:
		for _, header := range []string{"Content-Type", "Content-Length", "Content-Range", "Accept-Ranges"} {
			if v := res.Header.Get(header); v != "" {
				w.Header().Set(header, v)
			}
		}
		w.Header().Set("Cache-Control", "private, max-age=3600")
		w.WriteHeader(res.StatusCode)
		if r.Method != http.MethodHead {
			_, _ = io.Copy(w, res.Body)
		}
	}
}

func (p *playback) serveStream(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimPrefix(r.URL.Path, libraryStreamPrefix)
	format := queryText(r.URL.Query(), "format", "opus")
	name := queryText(r.URL.Query(), "maxBitRate", "")
	var rate int
	if name != "" {
		for _, ch := range name {
			if ch < '0' || ch > '9' {
				http.Error(w, "Bad Request", http.StatusBadRequest)
				return
			}
		}
		n, err := strconv.ParseUint(name, 10, 64)
		if err != nil {
			n = 320
		}
		rate = int(min(uint64(320), max(uint64(32), n)))
	}
	variant, known := transcodeFormats[format]
	if !navidromeSongID.MatchString(id) || (!known && format != "raw") {
		http.Error(w, "Bad Request", http.StatusBadRequest)
		return
	}
	if format == "raw" {
		p.serveRaw(w, r, id)
		return
	}
	if p.navidrome.pass == "" {
		http.Error(w, "Service Unavailable", http.StatusServiceUnavailable)
		return
	}
	name = fmt.Sprintf("%s.%s%d%s", id, format, rate, variant.suffix)
	final, job := p.transcoded(id, format, rate, name)
	if job == nil {
		audioFile(w, r, final, variant.mediaType)
		return
	}
	p.serveGrowing(w, r, job, final, variant.mediaType)
}

type transcode struct {
	part    string
	mu      sync.Mutex
	signals chan struct{}
	written int64
	done    bool
	ok      bool
}

func (t *transcode) changed(written int64, done, ok bool) {
	t.mu.Lock()
	defer t.mu.Unlock()
	t.written, t.done, t.ok = written, done, ok
	close(t.signals)
	t.signals = make(chan struct{})
}

func (t *transcode) current() (int64, bool, bool, <-chan struct{}) {
	t.mu.Lock()
	defer t.mu.Unlock()
	return t.written, t.done, t.ok, t.signals
}

func (p *playback) transcoded(id, format string, rate int, name string) (string, *transcode) {
	final := filepath.Join(p.cacheDir, name)
	p.mu.Lock()
	defer p.mu.Unlock()
	if info, err := os.Stat(final); err == nil && info.Mode().IsRegular() && info.Size() >= 1024 {
		now := time.Now()
		_ = os.Chtimes(final, now, now)
		return final, nil
	}
	if running := p.transcodes[name]; running != nil {
		return final, running
	}
	suffix := make([]byte, 4)
	_, _ = rand.Read(suffix)
	job := &transcode{part: fmt.Sprintf("%s.%x.part", final, suffix), signals: make(chan struct{})}
	p.transcodes[name] = job
	go p.generate(job, id, format, rate, name, final)
	return final, job
}

func (p *playback) pruneTranscodes() {
	entries, err := os.ReadDir(p.cacheDir)
	if err != nil {
		return
	}
	type asset struct {
		name  string
		mtime time.Time
		size  int64
	}
	var known []asset
	var bytes int64
	active := make(map[string]bool)
	p.mu.Lock()
	for _, job := range p.transcodes {
		active[filepath.Base(job.part)] = true
	}
	p.mu.Unlock()
	for _, entry := range entries {
		info, err := entry.Info()
		if err != nil || !info.Mode().IsRegular() {
			continue
		}
		if strings.HasSuffix(entry.Name(), ".part") {
			if !active[entry.Name()] && time.Since(info.ModTime()) > time.Hour {
				_ = os.Remove(filepath.Join(p.cacheDir, entry.Name()))
			}
			continue
		}
		bytes += info.Size()
		known = append(known, asset{entry.Name(), info.ModTime(), info.Size()})
	}
	sort.Slice(known, func(i, j int) bool { return known[i].mtime.Before(known[j].mtime) })
	for _, asset := range known {
		if bytes <= p.cacheLimit {
			break
		}
		if err := os.Remove(filepath.Join(p.cacheDir, asset.name)); err == nil {
			bytes -= asset.size
		}
	}
}

func (p *playback) generate(job *transcode, id, format string, rate int, name, final string) {
	var written int64
	ok := false
	defer func() {
		if !ok {
			_ = os.Remove(job.part)
		}
		job.changed(written, true, ok)
		p.mu.Lock()
		delete(p.transcodes, name)
		p.mu.Unlock()
	}()
	p.transcodeSlots <- struct{}{}
	defer func() { <-p.transcodeSlots }()
	if err := os.MkdirAll(p.cacheDir, 0777); err != nil {
		return
	}
	p.pruneTranscodes()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Minute)
	defer cancel()
	res, err := p.navidrome.stream(ctx, id, format, rate, "")
	if err != nil {
		return
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK || upstreamError(res.Header.Get("Content-Type")) {
		return
	}
	out, err := os.OpenFile(job.part, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0666)
	if err != nil {
		return
	}
	defer out.Close()
	buffer := make([]byte, 64<<10)
	for {
		n, readErr := res.Body.Read(buffer)
		if n > 0 {
			count, writeErr := out.Write(buffer[:n])
			if writeErr != nil || count != n {
				return
			}
			written += int64(n)
			job.changed(written, false, false)
		}
		if readErr == io.EOF || (readErr == io.ErrUnexpectedEOF && res.ContentLength > 0 && written >= res.ContentLength-res.ContentLength/10) {
			break
		}
		if readErr != nil {
			return
		}
	}
	if written < 1024 || (res.ContentLength > 0 && written < res.ContentLength-res.ContentLength/10) {
		return
	}
	if out.Close() != nil {
		return
	}
	ok = os.Rename(job.part, final) == nil
}

func (p *playback) serveGrowing(w http.ResponseWriter, r *http.Request, job *transcode, final, mediaType string) {
	rng := strings.TrimSpace(r.Header.Get("Range"))
	seek := rng != "" && rng != "bytes=0-"
	limit := 30 * time.Second
	if seek {
		limit = 120 * time.Second
	}
	ctx, cancel := context.WithTimeout(r.Context(), limit)
	defer cancel()
	for {
		written, done, ok, signal := job.current()
		if done {
			if ok {
				audioFile(w, r, final, mediaType)
			} else {
				http.Error(w, "Bad Gateway", http.StatusBadGateway)
			}
			return
		}
		if written > 0 && !seek {
			break
		}
		select {
		case <-signal:
		case <-ctx.Done():
			http.Error(w, "Bad Gateway", http.StatusBadGateway)
			return
		}
	}
	w.Header().Set("Content-Type", mediaType)
	w.Header().Set("Accept-Ranges", "none")
	w.Header().Set("Cache-Control", "private, no-store")
	w.WriteHeader(http.StatusOK)
	if r.Method == http.MethodHead {
		return
	}
	reader, err := os.Open(job.part)
	if os.IsNotExist(err) {
		reader, err = os.Open(final)
	}
	if err != nil {
		return
	}
	defer reader.Close()
	chunk := make([]byte, 128<<10)
	for {
		_, done, _, signal := job.current()
		n, err := reader.Read(chunk)
		if n > 0 {
			if _, writeErr := w.Write(chunk[:n]); writeErr != nil {
				return
			}
			_ = http.NewResponseController(w).Flush()
			continue
		}
		if done || (err != nil && err != io.EOF) {
			return
		}
		select {
		case <-signal:
		case <-r.Context().Done():
			return
		}
	}
}

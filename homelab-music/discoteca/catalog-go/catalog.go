package catalog

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"
)

type catalogDocument struct {
	scanner  *scanner
	state    *catalogState
	tracks   *tracksStore
	covers   string
	metadata string
	jobs     *jobList

	cacheMu sync.Mutex
	cache   catalogSnapshot
}

type catalogSnapshot struct {
	key        [7]time.Time
	revision   uint64
	body, gzip []byte
	etag       string
}

func newCatalogDocument(sc *scanner, state *catalogState, tracks *tracksStore, jobs *jobList) *catalogDocument {
	return &catalogDocument{
		scanner: sc, state: state, tracks: tracks, jobs: jobs,
		covers: filepath.Join(sc.dataDir, "covers"), metadata: filepath.Join(sc.dataDir, "metadata_cache.json"),
	}
}

func logTail(path string, characters int) string {
	file, err := os.Open(path)
	if err != nil {
		return ""
	}
	defer file.Close()
	info, err := file.Stat()
	if err != nil || !info.Mode().IsRegular() {
		return ""
	}
	limit := int64(characters*4 + 3)
	if info.Size() > limit {
		_, _ = file.Seek(-limit, io.SeekEnd)
	}
	raw, _ := io.ReadAll(io.LimitReader(file, limit))
	text := []rune(strings.ToValidUTF8(string(raw), "�"))
	return string(text[max(0, len(text)-characters):])
}

func absentLocalFiles() object {
	return object{
		"present": false, "albumCount": 0, "trackCount": 0, "sizeMb": 0,
		"formats": []string{}, "folders": []string{}, "navidromeAlbums": []object{},
		"serverPending": []pendingEntry{}, "albums": object{},
	}
}

func defaultField(data object, key string, defaultValue any) any {
	if value, exists := data[key]; exists {
		return value
	}
	return defaultValue
}

func trackSizeSummary(tracks []object) object {
	var size int64
	var counted int
	var estimated bool
	for _, track := range tracks {
		n := int64(positiveNumber(track["sizeBytes"]))
		if n > 0 {
			size += n
			counted++
		}
		estimated = estimated || truthy(track["sizeEstimated"])
	}
	out := object{"sizeBytes": nil, "sizeEstimated": estimated, "sizedCount": counted, "trackCount": len(tracks)}
	if counted > 0 {
		out["sizeBytes"] = size
	}
	return out
}

func (s *catalogDocument) assemble(scan *libraryScan, logPath string, jobs []catalogJob) object {
	document, _ := readJSON[object](s.scanner.catalogPath)
	items := asObjects(document["items"])
	personal := stateChild(s.state.load(), "items")
	metadata, _ := readJSON[map[string]object](s.metadata)
	releases, _ := loadCuratedReleases(s.tracks.catalogPath, s.tracks.tracklistsPath)
	albumSizes := make(map[string]object)
	for _, release := range releases {
		if release.album == nil {
			continue
		}
		id := stringValue(release.item["id"])
		if albumSizes[id] == nil {
			albumSizes[id] = object{}
		}
		albumSizes[id][release.raw] = trackSizeSummary(release.tracks())
	}

	merged := make([]object, 0, len(items))
	for _, entry := range items {
		item := copyObject(entry)
		id := stringValue(item["id"])
		personalItem := stateChild(personal, id)
		local := scan.Items[id]
		if local == nil {
			local = absentLocalFiles()
		}
		meta := metadata[id]
		if meta == nil {
			meta = object{}
		}
		sizes := albumSizes[id]
		if sizes == nil {
			sizes = object{}
		}
		coverStamp := fileStamp(filepath.Join(s.covers, id+".jpg"))
		var coverURL any
		if !coverStamp.IsZero() {
			coverURL = "/covers/" + id + ".jpg?v=" + strconv.FormatInt(coverStamp.Unix(), 10)
		}
		status := personalItem["status"]
		if !truthy(status) {
			status = "a_baixar"
			pending, _ := local["serverPending"].([]pendingEntry)
			if local["present"] == true {
				status = "salvo"
			} else if len(pending) > 0 {
				status = "baixando"
			}
		}
		item["selected"] = defaultField(personalItem, "selected", defaultField(item, "defaultSelected", false))
		item["status"], item["notes"] = status, defaultField(personalItem, "notes", "")
		item["albumStates"], item["albumSizes"] = defaultField(personalItem, "albums", object{}), sizes
		item["hasCover"], item["coverUrl"] = coverURL != nil, coverURL
		item["metadata"], item["localFiles"] = meta, local
		merged = append(merged, item)
	}
	scanView := copyObject(scan.Scan)
	delete(scanView, "scannedEpoch")
	return object{
		"title": defaultField(document, "title", "Discoteca do Homelab"), "updatedAt": document["updatedAt"],
		"navidromeUrl": strings.TrimRight(s.scanner.navidrome.public, "/"), "scan": scanView,
		"jobs": jobs, "importLog": logTail(logPath, 3500), "items": merged,
	}
}

func (s *catalogDocument) payload(ctx context.Context) (catalogSnapshot, error) {
	scan := s.scanner.latest()
	if scan == nil {
		scan = s.scanner.first(ctx)
	}
	logPath := filepath.Join(s.scanner.inboxDir, ".import-status.log")
	key := [7]time.Time{scan.epoch, fileStamp(s.scanner.catalogPath), fileStamp(s.state.path),
		fileStamp(s.metadata), fileStamp(s.tracks.tracklistsPath), fileStamp(s.covers), fileStamp(logPath)}

	jobs, revision := s.jobs.snapshot()
	s.cacheMu.Lock()
	defer s.cacheMu.Unlock()
	if s.cache.key == key && s.cache.revision == revision && s.cache.body != nil {
		return s.cache, nil
	}
	var out bytes.Buffer
	encoder := json.NewEncoder(&out)
	encoder.SetEscapeHTML(false)
	if err := encoder.Encode(s.assemble(scan, logPath, jobs)); err != nil {
		return catalogSnapshot{}, err
	}
	body := bytes.TrimSuffix(out.Bytes(), []byte("\n"))
	s.cache = catalogSnapshot{key: key, revision: revision, body: body, gzip: gzipBytes(body), etag: makeETag("catalog", string(body))}
	return s.cache, nil
}

func (s *catalogDocument) serve(w http.ResponseWriter, r *http.Request) {
	response, err := s.payload(r.Context())
	if err != nil {
		sendJSON(w, r, http.StatusServiceUnavailable, object{"error": "Catálogo indisponível."})
		return
	}
	const cache = "private, no-cache"
	const json = "application/json; charset=utf-8"
	if hasETag(r.Header.Get("If-None-Match"), response.etag) {
		respond(w, r, http.StatusOK, nil, json, cache, response.etag, true)
		return
	}
	body := response.body
	if strings.Contains(strings.ToLower(r.Header.Get("Accept-Encoding")), "gzip") {
		body = response.gzip
		w.Header().Set("Content-Encoding", "gzip")
	}
	w.Header().Set("Vary", "Accept-Encoding")
	respond(w, r, http.StatusOK, body, json, cache, response.etag, false)
}

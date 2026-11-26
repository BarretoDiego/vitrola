package catalog

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"mime"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
)

const podcastAudioPrefix = "/api/podcasts/audio/"

type podcastShow struct {
	id    string
	title string
	cover string
}

var podcastShows = []podcastShow{
	{"nerdcast", "NerdCast", "podcast-nerdcast.jpg"},
	{"nerdtech", "NerdTech", "podcast-nerdtech.jpg"},
	{"caneca", "Caneca de Mamicas", "podcast-caneca-de-mamicas.jpg"},
	{"dlshow", "Desce a Letra Show", "podcast-desce-a-letra-show.jpg"},
	{"mrg", "Matando Robôs Gigantes", "podcast-mrg.jpg"},
}

var (
	podcastTypes = map[string]string{".mp3": "audio/mpeg", ".m4a": "audio/mp4", ".ogg": "audio/ogg", ".opus": "audio/ogg"}
	fileEpisode  = regexp.MustCompile(`(?i)^\d{4}-\d{2}-\d{2} - (?:NerdCast|DLShow)\s+(\d+)([a-z]?)\b`)
	episodeID    = regexp.MustCompile(`^[a-z0-9-]{1,48}$`)
)

type podcasts struct {
	indexPath string
	jobsPath  string
	library   string
	queue     sync.Mutex
}

type podcastJob struct {
	Status string `json:"status"`
}

func newPodcasts(dataDir, musicDir string) *podcasts {
	return &podcasts{
		indexPath: filepath.Join(dataDir, "podcast-catalog.json"),
		jobsPath:  filepath.Join(dataDir, "podcast-downloads"),
		library:   filepath.Join(musicDir, "Podcasts"),
	}
}

func showByID(id string) (podcastShow, bool) {
	for _, show := range podcastShows {
		if show.id == id {
			return show, true
		}
	}
	return podcastShow{}, false
}

func (p *podcasts) index() (map[string][]object, error) {
	published, err := readJSON[map[string][]object](p.indexPath)
	if errors.Is(err, os.ErrNotExist) {
		return nil, nil
	}
	var syntaxErr *json.SyntaxError
	if errors.As(err, &syntaxErr) || errors.Is(err, io.EOF) || errors.Is(err, io.ErrUnexpectedEOF) {
		return nil, nil
	}
	return published, err
}

func (p *podcasts) files(show podcastShow) (map[string]string, error) {
	root := filepath.Join(p.library, show.title)
	entries, err := os.ReadDir(root)
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return nil, err
	}
	files := make(map[string]string)
	for _, entry := range entries {
		name := entry.Name()
		ext := filepath.Ext(name)
		if _, supports := podcastTypes[strings.ToLower(ext)]; !supports || !entry.Type().IsRegular() {
			continue
		}
		stem := strings.TrimSuffix(name, ext)
		id := strings.TrimPrefix(stem, "episode-")
		if parts := fileEpisode.FindStringSubmatch(stem); parts != nil {
			number := strings.TrimLeft(parts[1], "0")
			if number == "" {
				number = "0"
			}
			id = number + strings.ToLower(parts[2])
		}
		if episodeID.MatchString(id) {
			files[id] = filepath.Join(root, name)
		}
	}
	return files, nil
}

func (p *podcasts) statuses(show string) (map[string]string, error) {
	entries, err := os.ReadDir(p.jobsPath)
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return nil, err
	}
	statuses := make(map[string]string)
	for _, entry := range entries {
		name := entry.Name()
		if !strings.HasSuffix(name, ".json") {
			continue
		}
		slug, tail, ok := strings.Cut(strings.TrimSuffix(name, ".json"), ".")
		if !ok || (show != "" && slug != show) {
			continue
		}
		status, err := readJSON[podcastJob](filepath.Join(p.jobsPath, name))
		if errors.Is(err, os.ErrNotExist) {
			continue
		}
		if err != nil {
			var syntaxErr *json.SyntaxError
			if errors.As(err, &syntaxErr) || errors.Is(err, io.EOF) || errors.Is(err, io.ErrUnexpectedEOF) {
				continue
			}
			return nil, err
		}
		if status.Status != "" {
			if show == "" {
				tail = slug + "." + tail
			}
			statuses[tail] = status.Status
		}
	}
	return statuses, nil
}

func findEpisode(episodes []object, id string) bool {
	for _, episode := range episodes {
		if episode["id"] == id {
			return true
		}
	}
	return false
}

func downloadPath(show, episode string) string {
	return podcastAudioPrefix + show + "/" + episode
}

func positiveNumber(value any) float64 {
	var n float64
	switch source := value.(type) {
	case json.Number:
		n, _ = source.Float64()
	case int64:
		n = float64(source)
	case float64:
		n = source
	}
	if n <= 0 || math.IsNaN(n) || math.IsInf(n, 0) {
		return 0
	}
	return n
}

func podcastEpisode(episode object, statuses map[string]string, files map[string]string, show podcastShow) (object, int64, bool) {
	id, _ := episode["id"].(string)
	var audioURL any
	var size int64
	if info, err := os.Stat(files[id]); err == nil {
		size = info.Size()
	}
	ready := size > 0
	status := statuses[id]
	if status == "" {
		status = "available"
	}
	if ready {
		status = "ready"
		audioURL = downloadPath(show.id, id)
	} else {
		if number, ok := episode["rssBytes"].(json.Number); ok && !truthy(episode["youtubeId"]) {
			if rss, err := number.Int64(); err == nil && rss >= 1024 {
				size = rss
			}
		}
		if size == 0 {
			size = int64(math.RoundToEven(positiveNumber(episode["durationSeconds"]) * 128 * 125))
		}
	}
	var number any
	if episode["number"] != nil {
		number = fmt.Sprint(episode["number"])
		if part, ok := episode["part"]; ok {
			number = fmt.Sprint(number, part)
		}
	}
	var bytes any
	if size > 0 {
		bytes = size
	}
	estimated := !ready && size > 0
	return object{
		"id": id, "title": episode["title"], "number": number,
		"publishedAt": episode["publishedAt"], "durationSeconds": episode["durationSeconds"],
		"sizeBytes": bytes, "sizeEstimated": estimated, "status": status, "audioUrl": audioURL,
	}, size, estimated
}

func (p *podcasts) catalog() (object, error) {
	index, err := p.index()
	if err != nil {
		return nil, err
	}
	shows := make([]object, 0, len(podcastShows))
	for _, show := range podcastShows {
		raw := index[show.id]
		if len(raw) == 0 {
			continue
		}
		files, err := p.files(show)
		if err != nil {
			return nil, err
		}
		statuses, err := p.statuses(show.id)
		if err != nil {
			return nil, err
		}
		var total int64
		var sizedCount int
		var estimated bool
		episodes := make([]object, 0, len(raw))
		for _, source := range raw {
			episode, size, estimate := podcastEpisode(source, statuses, files, show)
			episodes = append(episodes, episode)
			if size > 0 {
				total += size
				sizedCount++
			}
			estimated = estimated || estimate
		}
		var bytes any
		if sizedCount > 0 {
			bytes = total
		}
		shows = append(shows, object{
			"id": show.id, "title": show.title, "coverUrl": "/covers/" + show.cover,
			"sizeBytes": bytes, "sizeEstimated": estimated, "sizedCount": sizedCount, "episodes": episodes,
		})
	}
	return object{"shows": shows}, nil
}

var errQueueFull = errors.New("Fila cheia. Tente novamente em instantes.")

func (p *podcasts) enqueue(show podcastShow, id string) (object, error) {
	p.queue.Lock()
	defer p.queue.Unlock()

	files, err := p.files(show)
	if err != nil {
		return nil, err
	}
	if _, ready := files[id]; ready {
		return object{"status": "ready", "audioUrl": downloadPath(show.id, id)}, nil
	}
	statuses, err := p.statuses("")
	if err != nil {
		return nil, err
	}
	name := show.id + "." + id
	status := statuses[name]
	if status == "queued" || status == "downloading" {
		return object{"status": status}, nil
	}
	pending := 0
	for _, other := range statuses {
		if other == "queued" || other == "downloading" {
			pending++
		}
	}
	if pending >= 30 {
		return nil, errQueueFull
	}

	status = "queued"
	return object{"status": status}, writeJSON(filepath.Join(p.jobsPath, name+".json"), podcastJob{status}, false)
}

func (p *podcasts) serveEnqueue(w http.ResponseWriter, r *http.Request) {
	contentType, _, _ := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if contentType != "application/json" || r.ContentLength <= 0 || r.ContentLength > 2048 {
		sendJSON(w, r, http.StatusBadRequest, object{"error": "Envie o programa e o episódio em JSON."})
		return
	}
	data, readErr := io.ReadAll(http.MaxBytesReader(w, r.Body, 2048))
	body, decodeErr := decodeObject(data)
	slug, _ := body["showId"].(string)
	id, _ := body["episodeId"].(string)
	show, found := showByID(slug)
	if readErr != nil || decodeErr != nil || !found || !episodeID.MatchString(id) {
		sendJSON(w, r, http.StatusBadRequest, object{"error": "Programa ou episódio inválido."})
		return
	}
	index, err := p.index()
	if err == nil && !findEpisode(index[slug], id) {
		sendJSON(w, r, http.StatusNotFound, object{"error": "Episódio fora do catálogo."})
		return
	}
	if err == nil {
		var payload object
		payload, err = p.enqueue(show, id)
		if err == nil {
			code := http.StatusAccepted
			if payload["status"] == "ready" {
				code = http.StatusOK
			}
			sendJSON(w, r, code, payload)
			return
		}
	}
	if errors.Is(err, errQueueFull) {
		sendJSON(w, r, http.StatusTooManyRequests, object{"error": errQueueFull.Error()})
		return
	}
	sendJSON(w, r, http.StatusServiceUnavailable, object{"error": "Não foi possível enfileirar o episódio."})
}

func (p *podcasts) serveAudio(w http.ResponseWriter, r *http.Request) {
	slug, id, ok := strings.Cut(strings.TrimPrefix(r.URL.Path, podcastAudioPrefix), "/")
	show, found := showByID(slug)
	if !ok || !found || !episodeID.MatchString(id) {
		http.NotFound(w, r)
		return
	}
	index, err := p.index()
	if err != nil || !findEpisode(index[slug], id) {
		http.NotFound(w, r)
		return
	}
	files, err := p.files(show)
	if file := files[id]; err == nil && file != "" {
		audioFile(w, r, file, podcastTypes[strings.ToLower(filepath.Ext(file))])
		return
	}
	http.NotFound(w, r)
}

var audioRange = regexp.MustCompile(`^bytes=([0-9]{0,20})-([0-9]{0,20})$`)

func rangeBounds(header string, size uint64) (uint64, uint64, bool) {
	parts := audioRange.FindStringSubmatch(header)
	if len(parts) != 3 || size == 0 {
		return 0, 0, false
	}
	last := size - 1
	if parts[1] == "" {
		count, err := strconv.ParseUint(parts[2], 10, 64)
		if errors.Is(err, strconv.ErrRange) {
			count = size
		} else if err != nil || count == 0 {
			return 0, 0, false
		}
		return size - min(count, size), last, true
	}
	first, err := strconv.ParseUint(parts[1], 10, 64)
	if err != nil || first >= size {
		return 0, 0, false
	}
	if parts[2] != "" {
		end, _ := strconv.ParseUint(parts[2], 10, 64)
		last = min(end, last)
	}
	return first, last, first <= last
}

func audioFile(w http.ResponseWriter, r *http.Request, filename, contentType string) {
	file, err := os.Open(filename)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	defer file.Close()
	audioContent(w, r, file, contentType)
}

func audioContent(w http.ResponseWriter, r *http.Request, file *os.File, contentType string) {
	info, err := file.Stat()
	if err != nil || !info.Mode().IsRegular() {
		http.NotFound(w, r)
		return
	}
	var first int64
	length := info.Size()
	status := http.StatusOK
	if spec := r.Header.Get("Range"); spec != "" {
		start, end, ok := rangeBounds(spec, uint64(length))
		if !ok {
			w.Header().Set("Content-Range", fmt.Sprintf("bytes */%d", length))
			w.Header().Set("Content-Length", "0")
			w.WriteHeader(http.StatusRequestedRangeNotSatisfiable)
			return
		}
		w.Header().Set("Content-Range", fmt.Sprintf("bytes %d-%d/%d", start, end, length))
		first, length, status = int64(start), int64(end-start+1), http.StatusPartialContent
	}
	w.Header().Set("Content-Type", contentType)
	w.Header().Set("Accept-Ranges", "bytes")
	w.Header().Set("Content-Length", strconv.FormatInt(length, 10))
	w.Header().Set("Cache-Control", "private, max-age=3600")
	w.Header().Set("ETag", fmt.Sprintf(`"%x-%x"`, info.ModTime().UnixNano(), info.Size()))
	w.Header().Set("Last-Modified", info.ModTime().UTC().Format(http.TimeFormat))
	if query := r.URL.Query()["download"]; len(query) == 1 && query[0] == "1" {
		w.Header().Set("Content-Disposition", "attachment; filename*=UTF-8''"+encodeFilename(info.Name()))
	}
	w.WriteHeader(status)
	if r.Method != http.MethodHead {
		_, _ = io.Copy(w, io.NewSectionReader(file, first, length))
	}
}

func encodeFilename(filename string) string {
	const hex = "0123456789ABCDEF"
	var out strings.Builder
	for _, c := range []byte(filename) {
		switch {
		case c >= 'A' && c <= 'Z', c >= 'a' && c <= 'z', c >= '0' && c <= '9', strings.ContainsRune("-._~", rune(c)):
			out.WriteByte(c)
		default:
			out.WriteByte('%')
			out.WriteByte(hex[c>>4])
			out.WriteByte(hex[c&15])
		}
	}
	return out.String()
}

package catalog

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"mime"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"unicode/utf8"
)

var errPlaylistMissing = errors.New("Playlist indisponível.")
var errPlaylistData = errors.New("Dados inválidos.")

type playlistsStore struct {
	presets, saved string
	tracks         *tracksStore
	mu             sync.Mutex
}

func newPlaylistsStore(appDir, dataDir string, tracks *tracksStore) *playlistsStore {
	return &playlistsStore{
		presets: filepath.Join(appDir, "playlist_presets.json"),
		saved:   filepath.Join(dataDir, "playlists.json"),
		tracks:  tracks,
	}
}

func (p *playlistsStore) read() ([]object, error) {
	playlists, err := readJSON[[]object](p.saved)
	if errors.Is(err, os.ErrNotExist) {
		playlists, err = readJSON[[]object](p.presets)
	}
	return playlists, err
}

func asObjects(value any) []object {
	switch entries := value.(type) {
	case []object:
		return entries
	case []any:
		values := make([]object, 0, len(entries))
		for _, entry := range entries {
			if raw, ok := entry.(map[string]any); ok {
				values = append(values, raw)
			}
		}
		return values
	default:
		return nil
	}
}

func playlistDetails(playlist object, includeTracks bool) object {
	list := asObjects(playlist["tracks"])
	tracks := make([]object, 0, len(list))
	covers := make([]string, 0, 4)
	var duration, totalSize float64
	var sizedCount int
	var estimated bool
	hasDuration := len(list) > 0
	for _, item := range list {
		track := copyObject(item)
		bitRate := track["bitRate"]
		if !truthy(bitRate) && strings.HasPrefix(stringValue(track["id"]), curatedTrackPrefix) {
			bitRate = json.Number("900")
		}
		size, approximated := mediaSize(track["sizeBytes"], track["duration"], bitRate)
		track["sizeBytes"] = size
		track["sizeEstimated"] = approximated || truthy(track["sizeEstimated"])
		tracks = append(tracks, track)
		if src := stringValue(track["coverUrl"]); src != "" && len(covers) < 4 && !slices.Contains(covers, src) {
			covers = append(covers, src)
		}
		seconds := positiveNumber(track["duration"])
		hasDuration = hasDuration && seconds > 0
		duration += seconds
		if known := positiveNumber(size); known > 0 {
			totalSize += known
			sizedCount++
		}
		estimated = estimated || truthy(track["sizeEstimated"])
	}
	out := object{
		"id": playlist["id"], "name": playlist["name"], "description": playlist["description"],
		"count": len(list), "covers": covers,
		"sizeBytes": nil, "sizeEstimated": estimated, "sizedCount": sizedCount,
		"duration": nil,
	}
	if sizedCount > 0 {
		out["sizeBytes"] = int64(totalSize)
	}
	if hasDuration {
		out["duration"] = duration
	}
	if includeTracks {
		out["tracks"] = tracks
	}
	return out
}

func (p *playlistsStore) get(id string) (object, error) {
	p.mu.Lock()
	defer p.mu.Unlock()
	playlists, err := p.read()
	if err != nil {
		return nil, err
	}
	if id == "" {
		list := make([]object, 0, len(playlists))
		for _, item := range playlists {
			list = append(list, playlistDetails(item, false))
		}
		return object{"playlists": list}, nil
	}
	for _, item := range playlists {
		if item["id"] == id {
			return object{"playlist": playlistDetails(item, true)}, nil
		}
	}
	return nil, errPlaylistMissing
}

func (p *playlistsStore) update(ctx context.Context, body object) (object, bool, error) {
	action, _ := body["action"].(string)
	switch action {
	case "create", "edit", "add", "remove", "move":
	default:
		return nil, false, fmt.Errorf("Ação inválida.")
	}

	var name, description string
	if action == "create" || action == "edit" {
		for key, field := range map[string]*string{"name": &name, "description": &description} {
			if value, exists := body[key]; exists {
				text, ok := value.(string)
				if !ok {
					return nil, false, fmt.Errorf("Informe um nome e uma descrição em texto.")
				}
				*field = strings.TrimSpace(text)
			}
		}
		if name == "" || utf8.RuneCountInString(name) > 80 || utf8.RuneCountInString(description) > 240 {
			return nil, false, fmt.Errorf("Informe um nome de até 80 caracteres e uma descrição de até 240.")
		}
	}
	trackID := stringValue(body["trackId"])
	var track object
	if action == "add" {
		var err error
		track, err = p.tracks.resolve(ctx, trackID)
		if err != nil {
			return nil, false, err
		}
	}

	p.mu.Lock()
	defer p.mu.Unlock()
	playlists, err := p.read()
	if err != nil {
		return nil, false, err
	}
	var playlist object
	if action == "create" {
		id := make([]byte, 16)
		_, _ = rand.Read(id)
		id[6] = (id[6] & 0x0f) | 0x40
		id[8] = (id[8] & 0x3f) | 0x80
		playlist = object{"id": fmt.Sprintf("%x", id), "name": name, "description": description, "tracks": []object{}}
		playlists = append(playlists, playlist)
	} else {
		playlistID, _ := body["id"].(string)
		for _, item := range playlists {
			if item["id"] == playlistID {
				playlist = item
				break
			}
		}
		if playlist == nil {
			return nil, false, errPlaylistMissing
		}
		tracks := asObjects(playlist["tracks"])
		position := slices.IndexFunc(tracks, func(item object) bool { return item["id"] == trackID })
		switch {
		case action == "edit":
			playlist["name"], playlist["description"] = name, description
		case action == "add" && position < 0:
			playlist["tracks"] = append(tracks, track)
		case action == "remove" && position >= 0:
			out := slices.Delete(tracks, position, position+1)
			playlist["tracks"] = out
		case action == "move" && position >= 0:
			direction, _ := body["direction"].(json.Number)
			delta, _ := direction.Float64()
			if delta != -1 && delta != 1 && body["direction"] != true {
				return nil, false, fmt.Errorf("Posição inválida.")
			}
			if body["direction"] == true {
				delta = 1
			}
			target := position + int(delta)
			if target >= 0 && target < len(tracks) {
				tracks[position], tracks[target] = tracks[target], tracks[position]
			}
			playlist["tracks"] = tracks
		}
	}
	if err := writeJSON(p.saved, playlists, true); err != nil {
		return nil, false, err
	}
	return object{"playlist": playlistDetails(playlist, true)}, action == "create", nil
}

func (p *playlistsStore) serve(w http.ResponseWriter, r *http.Request) {
	if r.Method == http.MethodGet {
		payload, err := p.get(queryText(r.URL.Query(), "id", ""))
		switch {
		case err == nil:
			sendJSON(w, r, http.StatusOK, payload)
		case errors.Is(err, errPlaylistMissing):
			sendJSON(w, r, http.StatusNotFound, object{"error": err.Error()})
		default:
			sendJSON(w, r, http.StatusServiceUnavailable, object{"error": "As playlists estão indisponíveis."})
		}
		return
	}

	contentType, _, _ := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if contentType != "application/json" || r.ContentLength <= 0 || r.ContentLength > 8192 {
		sendJSON(w, r, http.StatusBadRequest, object{"error": "Envie os dados da playlist em JSON."})
		return
	}
	raw, readErr := io.ReadAll(http.MaxBytesReader(w, r.Body, 8192))
	body, err := decodeObject(raw)
	if readErr != nil || (err != nil && !json.Valid(raw)) {
		sendJSON(w, r, http.StatusBadRequest, object{"error": "JSON inválido."})
		return
	}
	if err != nil {
		sendJSON(w, r, http.StatusBadRequest, object{"error": errPlaylistData.Error()})
		return
	}
	response, created, err := p.update(r.Context(), body)
	var pathErr *os.PathError
	switch {
	case errors.Is(err, errPlaylistMissing), errors.Is(err, errUnavailableTrack):
		sendJSON(w, r, http.StatusNotFound, object{"error": err.Error()})
	case errors.Is(err, errNavidrome), errors.As(err, &pathErr):
		sendJSON(w, r, http.StatusServiceUnavailable, object{"error": "Não foi possível salvar a playlist."})
	case err != nil:
		sendJSON(w, r, http.StatusBadRequest, object{"error": err.Error()})
	case created:
		sendJSON(w, r, http.StatusCreated, response)
	default:
		sendJSON(w, r, http.StatusOK, response)
	}
}

package catalog

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"sync"
	"time"
)

type lidarr struct {
	base, key, catalogPath string
	client                 *http.Client
	state                  *catalogState
	jobs                   *jobList
	mu                     sync.Mutex
}

func (l *lidarr) request(ctx context.Context, method, path string, value any, output any) error {
	ctx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	var body io.Reader
	if value != nil {
		encoded, err := json.Marshal(value)
		if err != nil {
			return err
		}
		body = bytes.NewReader(encoded)
	}
	req, err := http.NewRequestWithContext(ctx, method, strings.TrimRight(l.base, "/")+"/api/v1"+path, body)
	if err != nil {
		return errors.New("Lidarr indisponível")
	}
	req.Header.Set("X-Api-Key", l.key)
	req.Header.Set("Content-Type", "application/json")
	res, err := l.client.Do(req)
	if err != nil {
		return errors.New("Lidarr indisponível")
	}
	defer res.Body.Close()
	if res.StatusCode < 200 || res.StatusCode >= 300 {
		return fmt.Errorf("Lidarr retornou HTTP %d", res.StatusCode)
	}
	if output == nil {
		_, _ = io.Copy(io.Discard, io.LimitReader(res.Body, 1<<20))
		return nil
	}
	decoder := json.NewDecoder(io.LimitReader(res.Body, 16<<20))
	decoder.UseNumber()
	return decoder.Decode(output)
}

type lidarrArtist struct {
	name        string
	discography bool
}

func (l *lidarr) selectedArtists() []lidarrArtist {
	document, _ := readJSON[catalogFile](l.catalogPath)
	state := stateChild(l.state.load(), "items")
	var names []lidarrArtist
	seen := make(map[string]bool)
	for _, item := range document.Items {
		selected := stateChild(state, stringValue(item["id"]))
		if !truthy(defaultField(selected, "selected", item["defaultSelected"])) {
			continue
		}
		name := stringValue(item["artist"])
		isDiscography := item["kind"] == "Discografia"
		if !isDiscography {
			for _, part := range artistDelimiter.Split(name, -1) {
				if trimmed := strings.TrimSpace(part); trimmed != "" {
					name = trimmed
					break
				}
			}
		}
		if key := normalizedText(name); key != "" && !seen[key] {
			seen[key] = true
			names = append(names, lidarrArtist{name, isDiscography})
		}
	}
	return names
}

func (l *lidarr) synchronize(current *catalogJob) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.key == "" {
		l.jobs.update(current, "error", "LIDARR_API_KEY nao configurada.")
		return
	}
	ctx := context.Background()
	var saved []object
	if err := l.request(ctx, http.MethodGet, "/artist", nil, &saved); err != nil {
		l.jobs.update(current, "error", err.Error())
		return
	}
	known := make(map[string]bool, len(saved))
	for _, artist := range saved {
		known[stringValue(artist["foreignArtistId"])] = true
	}
	desired := l.selectedArtists()
	added := 0
	for i, artist := range desired {
		l.jobs.update(current, "", fmt.Sprintf("Lidarr (%d/%d): %s", i+1, len(desired), artist.name))
		var suggestions []object
		encoded := encodeFilename(artist.name)
		if err := l.request(ctx, http.MethodGet, "/artist/lookup?term="+encoded, nil, &suggestions); err != nil || len(suggestions) == 0 {
			continue
		}
		suggestion := suggestions[0]
		foreignID := stringValue(suggestion["foreignArtistId"])
		if foreignID == "" || known[foreignID] {
			continue
		}
		monitor := "none"
		if artist.discography {
			monitor = "all"
		}
		body := object{
			"artistName": suggestion["artistName"], "foreignArtistId": foreignID, "qualityProfileId": 2, "metadataProfileId": 1,
			"rootFolderPath": "/music", "monitored": artist.discography, "monitorNewItems": monitor,
			"addOptions": object{"monitor": monitor, "searchForMissingAlbums": false},
		}
		if err := l.request(ctx, http.MethodPost, "/artist", body, nil); err == nil {
			known[foreignID] = true
			added++
		}
	}
	l.jobs.update(current, "done", fmt.Sprintf("Lidarr sincronizado: %d novos artistas cadastrados em perfil Lossless.", added))
}

func (l *lidarr) serve(w http.ResponseWriter, r *http.Request) {
	job, initial := l.jobs.record("lidarr", "Sincronizando artistas selecionados no Lidarr (Lossless)", "", "")
	go l.synchronize(job)
	sendJSON(w, r, http.StatusAccepted, object{"ok": true, "job": initial})
}

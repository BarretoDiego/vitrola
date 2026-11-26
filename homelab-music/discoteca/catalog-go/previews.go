package catalog

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"
)

type previews struct {
	catalogPath string
	cachePath   string
	client      *http.Client
	cacheMu     sync.Mutex
}

type previewQuery struct {
	name, country string
}

func (p *previews) fetch(ctx context.Context, queries []previewQuery, artist, album string, limit int, timed bool) []object {
	songs := make([]object, 0, limit)
	for _, query := range queries {
		seconds := 8
		if timed {
			seconds = 10
		}
		input := url.Values{"term": {query.name}, "entity": {"song"}, "country": {query.country}, "limit": {strconv.Itoa(limit)}}
		var response struct{ Results []object }
		requestCtx, cancel := context.WithTimeout(ctx, time.Duration(seconds)*time.Second)
		err := fetchJSON(requestCtx, p.client, "https://itunes.apple.com/search?"+input.Encode(), &response)
		cancel()
		if err != nil {
			continue
		}
		for _, item := range response.Results {
			if stringValue(item["previewUrl"]) == "" {
				continue
			}
			track := object{
				"trackName": defaultField(item, "trackName", ""), "artistName": defaultField(item, "artistName", artist),
				"collectionName": defaultField(item, "collectionName", album), "previewUrl": item["previewUrl"],
				"artworkUrl": strings.ReplaceAll(stringValue(item["artworkUrl100"]), "100x100bb", "300x300bb"),
			}
			if timed {
				track["durationMs"] = fallback(item["trackTimeMillis"], 30000)
			}
			songs = append(songs, track)
			if len(songs) == limit {
				break
			}
		}
		if len(songs) > 0 {
			break
		}
	}
	return songs
}

func fetchJSON(ctx context.Context, client *http.Client, address string, output any) error {
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, address, nil)
	if err != nil {
		return err
	}
	request.Header.Set("User-Agent", "HomelabDiscoteca/1.0")
	resp, err := client.Do(request)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return errNavidrome
	}
	decoder := json.NewDecoder(io.LimitReader(resp.Body, 16<<20))
	decoder.UseNumber()
	return decoder.Decode(output)
}

func (p *previews) byItem(ctx context.Context, id string) any {
	document, _ := readJSON[catalogFile](p.catalogPath)
	var item object
	for _, entry := range document.Items {
		if entry["id"] == id {
			item = entry
			break
		}
	}
	if item == nil {
		return []object{}
	}
	cache, _ := readJSON[map[string]object](p.cachePath)
	if saved := cache[id]["previewTracks"]; truthy(saved) {
		return saved
	}
	artist, album := stringValue(item["artist"]), stringValue(item["title"])
	term := stringValue(item["coverQuery"])
	if term == "" {
		term = artist + " " + album
	}
	primary, _, _ := strings.Cut(artist, "&")
	primary, _, _ = strings.Cut(primary, ",")
	fetched := p.fetch(ctx, []previewQuery{{term, "BR"}, {term, "US"}, {strings.TrimSpace(primary), "BR"}}, artist, album, 5, true)
	if len(fetched) > 0 {
		p.cacheMu.Lock()
		defer p.cacheMu.Unlock()
		cache, _ := readJSON[map[string]object](p.cachePath)
		if cache == nil {
			cache = make(map[string]object)
		}
		entry := cache[id]
		if entry == nil {
			entry = object{}
		}
		entry["previewTracks"] = fetched
		cache[id] = entry
		_ = writeJSON(p.cachePath, cache, true)
	}
	return fetched
}

func (p *previews) serve(w http.ResponseWriter, r *http.Request) {
	query := r.URL.Query()
	artist := strings.TrimSpace(queryText(query, "artist", ""))
	album := strings.TrimSpace(queryText(query, "album", ""))
	var tracks any
	if artist != "" && album != "" {
		album = strings.TrimSpace(albumParentheses.ReplaceAllString(album, ""))
		primary := strings.TrimSpace(artistDelimiter.Split(artist, 2)[0])
		both := primary + " " + album
		tracks = p.fetch(r.Context(), []previewQuery{{both, "BR"}, {both, "US"}, {primary, "BR"}}, artist, album, 4, false)
	} else {
		id := strings.TrimSpace(queryText(query, "id", ""))
		tracks = p.byItem(r.Context(), id)
	}
	sendJSON(w, r, http.StatusOK, object{"tracks": tracks})
}

func (n *navidrome) radios(ctx context.Context) []object {
	ctx, cancel := context.WithTimeout(ctx, 8*time.Second)
	defer cancel()
	var result struct {
		Response struct {
			Stations struct {
				Radio []object `json:"internetRadioStation"`
			} `json:"internetRadioStations"`
		} `json:"subsonic-response"`
	}
	if err := n.query(ctx, "getInternetRadioStations", url.Values{}, &result); err != nil || result.Response.Stations.Radio == nil {
		return []object{}
	}
	return result.Response.Stations.Radio
}

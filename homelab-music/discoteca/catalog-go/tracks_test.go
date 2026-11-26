package catalog

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

const fixtureTrackID = "catalog:rock-ventania:21522a3fbf29258a:4c244beb4d36be09bfe92d91"

func seedTracks(t *testing.T, s *server) {
	t.Helper()
	fixtureFile(t, filepath.Dir(s.tracks.catalogPath), "catalogo.json", `{"items":[{"id":"rock-ventania","artist":"Ventania","title":"Ventania","highlights":["Só para Loucos (2001)","Ladrão da Lua"]}]}`)
	fixtureFile(t, filepath.Dir(s.tracks.tracklistsPath), "tracklists.json", `{"rock-ventania:21522a3fbf29258a":{
		"raw":"Só para Loucos (2001)","artist":"Ventania","title":"Só para Loucos","year":"2001","source":"Deezer","url":"https://www.deezer.com/album/131964052",
		"tracks":[{"title":"Cogumelo Azul","disc":1,"number":1,"duration":258},{"title":"Edição","disc":1,"number":2,"duration":2}]}}`)
	fixtureFile(t, filepath.Dir(s.playlists.presets), "playlist_presets.json", `[{"id":"preset","name":"Uma lista","description":"Demonstração","tracks":[],"extra":"old"}]`)
}

func TestCuratedTrackIdentityAndFilters(t *testing.T) {
	s, _, _ := testServer(t)
	seedTracks(t, s)

	w := call(s, "GET", "/api/tracks?q=cogumelo+loucos&page=9&pageSize=1", "", nil)
	got := jsonResponse(t, w, 200)
	coverage := stateChild(got, "coverage")
	track := got["tracks"].([]any)[0].(map[string]any)
	if got["page"] != json.Number("1") || got["total"] != json.Number("1") || coverage["resolved"] != json.Number("1") || coverage["total"] != json.Number("2") {
		t.Fatalf("unexpected results: %s", w.Body)
	}
	if track["id"] != fixtureTrackID || track["coverUrl"] != "/api/album-cover?artist=Ventania&album=S%C3%B3+para+Loucos+%282001%29&v=2" || track["sizeBytes"] != json.Number("29025000") {
		t.Fatalf("track identity: %+v", track)
	}
	curated := "/api/tracks?item=rock-ventania&album=S%C3%B3+para+Loucos+%282001%29"
	w = call(s, "GET", curated, "", nil)
	if got := jsonResponse(t, w, 200); got["release"] != "Só para Loucos" || got["total"] != json.Number("2") {
		t.Fatalf("release filter: %s", w.Body)
	}
	if w := call(s, "GET", "/api/tracks?source=bogus", "", nil); w.Code != 400 {
		t.Fatalf("invalid source: %d %s", w.Code, w.Body)
	}
	now := time.Now().Add(time.Second)
	if err := os.Chtimes(s.tracks.tracklistsPath, now, now); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(s.tracks.tracklistsPath, []byte("{}"), 0600); err != nil {
		t.Fatal(err)
	}
	w = call(s, "GET", curated, "", nil)
	if got := jsonResponse(t, w, 200); got["total"] != json.Number("0") {
		t.Fatalf("track cache was stale: %s", w.Body)
	}
}

func TestPlaylistCreateAddRemoveAndReload(t *testing.T) {
	s, data, _ := testServer(t)
	seedTracks(t, s)
	w := call(s, "GET", "/api/playlists?id=preset", "", nil)
	if got := stateChild(jsonResponse(t, w, 200), "playlist"); got["name"] != "Uma lista" || got["count"] != json.Number("0") {
		t.Fatalf("unexpected preset: %s", w.Body)
	}
	w = call(s, "POST", "/api/playlists", `{"action":"create","name":" Nova "}`, jsonHeader)
	id := stringValue(stateChild(jsonResponse(t, w, 201), "playlist")["id"])
	if len(id) != 32 {
		t.Fatalf("new id: %s", id)
	}
	for range 2 {
		w = call(s, "POST", "/api/playlists", fmt.Sprintf(`{"action":"add","id":%q,"trackId":%q}`, id, fixtureTrackID), jsonHeader)
		got := stateChild(jsonResponse(t, w, 200), "playlist")
		if got["count"] != json.Number("1") || got["sizeBytes"] != json.Number("29025000") || got["duration"] != json.Number("258") || got["sizeEstimated"] != true {
			t.Fatalf("added playlist: %s", w.Body)
		}
	}
	path := filepath.Join(data, "playlists.json")
	saved, err := readJSON[[]object](path)
	if err != nil || len(saved) != 2 || saved[0]["extra"] != "old" {
		t.Fatalf("save lost data: %+v, %v", saved, err)
	}
	other := newServer(filepath.Dir(s.playlists.presets), data, "", "", "", false)
	w = call(other, "GET", "/api/playlists?id="+id, "", nil)
	if got := stateChild(jsonResponse(t, w, 200), "playlist"); got["name"] != "Nova" || got["count"] != json.Number("1") {
		t.Fatalf("reloaded: %s", w.Body)
	}
	w = call(s, "POST", "/api/playlists", fmt.Sprintf(`{"action":"remove","id":%q,"trackId":%q}`, id, fixtureTrackID), jsonHeader)
	if stateChild(jsonResponse(t, w, 200), "playlist")["count"] != json.Number("0") {
		t.Fatalf("remove: %s", w.Body)
	}
}

func TestLibraryTracksFromNavidrome(t *testing.T) {
	var requests atomic.Int32
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		requests.Add(1)
		query := r.URL.Query()
		if r.URL.Path != "/rest/search3.view" || query.Get("songOffset") != "0" || query.Get("songCount") != "500" || query.Get("p") != "enc:66697874757265" {
			t.Errorf("unexpected Navidrome search: %v", r.URL)
		}
		fmt.Fprint(w, `{"subsonic-response":{"status":"ok","searchResult3":{"song":[
			{"id":"track-1","title":"Música","album":"Album","albumId":"a:b","artist":"Artista","displayArtist":"Artista Amostra","duration":10,"bitRate":200,"suffix":"flac","explicitStatus":"clean","path":"Album/track.flac"},
			{"id":"p1","title":"Podcast","path":"Podcast/Podcasts/episode.mp3"},
			{"id":"p2","title":"Podcast","genres":[{"name":"pódcast"}]},
			{"id":"v1","title":"Video","isVideo":true}]}}}`)
	}))
	defer upstream.Close()
	s, _, _ := testServer(t)
	s.tracks.navidrome = &navidrome{base: upstream.URL, public: "https://homelab.example:8470", user: "local", pass: "fixture", client: upstream.Client()}
	for _, path := range []string{"/api/tracks?source=library", "/api/tracks?source=library&q=musica"} {
		w := call(s, "GET", path, "", nil)
		response := jsonResponse(t, w, 200)
		track := response["tracks"].([]any)[0].(map[string]any)
		if response["total"] != json.Number("1") || response["coverage"] != nil || track["id"] != "library:track-1" || track["sizeBytes"] != json.Number("250000") ||
			track["sizeEstimated"] != true || track["explicit"] != false || track["audioUrl"] != "/api/music/audio/track-1" ||
			!strings.Contains(stringValue(track["url"]), "/a%3Ab/show") {
			t.Fatalf("unexpected library page: %s", w.Body)
		}
	}
	if requests.Load() != 1 {
		t.Fatalf("Navidrome requests: %d", requests.Load())
	}
}

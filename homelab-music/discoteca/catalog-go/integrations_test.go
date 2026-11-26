package catalog

import (
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

type fixtureTransport func(*http.Request) (*http.Response, error)

func (fn fixtureTransport) RoundTrip(r *http.Request) (*http.Response, error) { return fn(r) }

func TestPreviewFallbackAndLegacyCache(t *testing.T) {
	s, data, _ := testServer(t)
	fixtureFile(t, filepath.Dir(s.previews.catalogPath), "catalogo.json", `{"items":[{"id":"item","artist":"Solo & Guest","title":"Title","coverQuery":"fixture query"}]}`)
	fixtureFile(t, data, "metadata_cache.json", `{"item":{"coverUrl":"old"},"other":{"notes":"keep"}}`)
	var countries []string
	s.previews.client = &http.Client{Transport: fixtureTransport(func(req *http.Request) (*http.Response, error) {
		query := req.URL.Query()
		countries = append(countries, query.Get("country"))
		if req.URL.Host != "itunes.apple.com" || query.Get("entity") != "song" {
			t.Errorf("preview request: %s", req.URL)
		}
		body := `{"results":[]}`
		if len(countries)%2 == 0 {
			body = `{"results":[{"trackName":"Track","previewUrl":"https://audio.example/clip","artworkUrl100":"cover/100x100bb.jpg","trackTimeMillis":1234}]}`
		}
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(body))}, nil
	})}
	for range 2 {
		w := call(s, "GET", "/api/preview?id=item", "", nil)
		track := asObjects(jsonResponse(t, w, 200)["tracks"])[0]
		if track["artistName"] != "Solo & Guest" || track["collectionName"] != "Title" || track["artworkUrl"] != "cover/300x300bb.jpg" || stringValue(track["durationMs"]) != "1234" {
			t.Fatalf("preview output: %s", w.Body)
		}
	}
	if len(countries) != 2 || countries[0] != "BR" || countries[1] != "US" {
		t.Fatalf("preview fallback or cache: %+v", countries)
	}
	cache, err := readJSON[map[string]object](s.previews.cachePath)
	if err != nil || cache["item"]["coverUrl"] != "old" || cache["other"]["notes"] != "keep" {
		t.Fatalf("metadata cache lost data: %+v, %v", cache, err)
	}
	w := call(s, "GET", "/api/preview?artist=Solo&album=Title", "", nil)
	if track := asObjects(jsonResponse(t, w, 200)["tracks"])[0]; track["durationMs"] != nil {
		t.Fatalf("album preview contract: %s", w.Body)
	}
}

func TestRadiosFromNavidrome(t *testing.T) {
	s, _, _ := testServer(t)
	mockPlayback(t, s, func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/rest/getInternetRadioStations.view" {
			t.Errorf("station path: %s", r.URL)
		}
		fmt.Fprint(w, `{"subsonic-response":{"internetRadioStations":{"internetRadioStation":[{"id":"radio","name":"Rádio"}]}}}`)
	})
	w := call(s, "GET", "/api/radios", "", nil)
	if stations := asObjects(jsonResponse(t, w, 200)["radios"]); len(stations) != 1 || stations[0]["name"] != "Rádio" {
		t.Fatalf("stations: %s", w.Body)
	}
}

func TestLidarrJobAddsSelectedArtistWithoutSearching(t *testing.T) {
	s, data, _ := testServer(t)
	s.scan.inboxDir = filepath.Join(data, "inbox")
	fixtureFile(t, filepath.Dir(s.lidarr.catalogPath), "catalogo.json", `{"items":[
		{"id":"a","artist":"Artista & Convidado","kind":"Discografia","defaultSelected":true},
		{"id":"b","artist":"Outro","defaultSelected":true},
		{"id":"c","artist":"Ignore","defaultSelected":true}]}`)
	fixtureFile(t, data, "estado.json", `{"items":{"c":{"selected":false}}}`)
	var writes atomic.Int32
	mock := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("X-Api-Key") != "fixture" {
			t.Errorf("missing Lidarr authentication")
		}
		switch {
		case r.URL.Path == "/api/v1/artist" && r.Method == "GET":
			fmt.Fprint(w, `[{"foreignArtistId":"already"}]`)
		case r.URL.Path == "/api/v1/artist/lookup":
			switch r.URL.Query().Get("term") {
			case "Artista & Convidado":
				fmt.Fprint(w, `[{"artistName":"Artista & Convidado","foreignArtistId":"new"}]`)
			case "Outro":
				fmt.Fprint(w, `[{"artistName":"Outro","foreignArtistId":"already"}]`)
			default:
				t.Errorf("unexpected artist lookup: %s", r.URL)
			}
		case r.URL.Path == "/api/v1/artist" && r.Method == "POST":
			writes.Add(1)
			raw, _ := io.ReadAll(r.Body)
			doc, err := decodeObject(raw)
			if err != nil || doc["foreignArtistId"] != "new" || doc["monitorNewItems"] != "all" || stateChild(doc, "addOptions")["searchForMissingAlbums"] != false {
				t.Errorf("Lidarr create: %s, %v", raw, err)
			}
			fmt.Fprint(w, `{}`)
		default:
			t.Errorf("unexpected Lidarr %s %s", r.Method, r.URL)
		}
	}))
	defer mock.Close()
	s.lidarr.base, s.lidarr.key, s.lidarr.client = mock.URL, "fixture", mock.Client()
	w := call(s, "POST", "/api/lidarr/sync", "", nil)
	initial := stateChild(jsonResponse(t, w, 202), "job")
	if initial["status"] != "running" || initial["kind"] != "lidarr" {
		t.Fatalf("job acceptance: %v", initial)
	}
	deadline := time.Now().Add(time.Second)
	for time.Now().Before(deadline) {
		w = call(s, "GET", "/api/jobs", "", nil)
		jobs := asObjects(jsonResponse(t, w, 200)["jobs"])
		if jobs[0]["status"] == "done" {
			if writes.Load() != 1 || !strings.Contains(stringValue(jobs[0]["detail"]), "1 novos artistas") {
				t.Fatalf("Lidarr job result: %s", w.Body)
			}
			return
		}
		time.Sleep(time.Millisecond)
	}
	t.Fatal("Lidarr job not finished")
}

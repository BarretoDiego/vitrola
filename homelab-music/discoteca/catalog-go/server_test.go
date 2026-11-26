package catalog

import (
	"compress/gzip"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
)

func testServer(t *testing.T) (*server, string, string) {
	t.Helper()
	root := t.TempDir()
	data := filepath.Join(root, "data")
	music := filepath.Join(root, "music")
	return newServer(root, data, music, "", "", false), data, music
}

func fixtureFile(t *testing.T, root, name, contents string) {
	t.Helper()
	name = filepath.Join(root, name)
	if err := os.MkdirAll(filepath.Dir(name), 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(name, []byte(contents), 0600); err != nil {
		t.Fatal(err)
	}
}

func call(handler http.Handler, method, url, body string, headers map[string]string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(method, url, strings.NewReader(body))
	for key, value := range headers {
		req.Header.Set(key, value)
	}
	out := httptest.NewRecorder()
	handler.ServeHTTP(out, req)
	return out
}

var jsonHeader = map[string]string{"Content-Type": "application/json"}

func jsonResponse(t *testing.T, response *httptest.ResponseRecorder, wantCode int) object {
	t.Helper()
	if response.Code != wantCode {
		t.Fatalf("status %d, want %d: %s", response.Code, wantCode, response.Body.String())
	}
	document, err := decodeObject(response.Body.Bytes())
	if err != nil {
		t.Fatal(err)
	}
	return document
}

func TestStaticContract(t *testing.T) {
	s, _, _ := testServer(t)
	body := strings.Repeat("window.status = 'fixture';", 100)
	fixtureFile(t, s.staticDir, "app.js", body)
	first := call(s, "GET", "/app.js?v=1", "", map[string]string{"Accept-Encoding": "gzip"})
	if first.Code != 200 || first.Header().Get("Cache-Control") != immutable || first.Header().Get("Content-Encoding") != "gzip" {
		t.Fatalf("static response: %d %v", first.Code, first.Header())
	}
	reader, err := gzip.NewReader(first.Body)
	if err != nil {
		t.Fatal(err)
	}
	decoded, err := io.ReadAll(reader)
	_ = reader.Close()
	if err != nil || string(decoded) != body {
		t.Fatalf("incorrect gzip payload: %v", err)
	}
	head := call(s, "HEAD", "/app.js", "", nil)
	if head.Code != 200 || head.Body.Len() != 0 || head.Header().Get("Content-Length") != fmt.Sprint(len(body)) {
		t.Fatalf("HEAD: %d %v %q", head.Code, head.Header(), head.Body.Bytes())
	}
	cached := call(s, "GET", "/app.js?v=1", "", map[string]string{"If-None-Match": first.Header().Get("ETag")})
	if cached.Code != 304 || cached.Body.Len() != 0 {
		t.Fatalf("conditional GET: %d, %s", cached.Code, cached.Body)
	}
}

func TestCatalogAuthContract(t *testing.T) {
	s := newServer("", "", "", "catalog", "local", true)
	w := call(s, "GET", "/api/health", "", nil)
	if w.Code != 401 || w.Header().Get("WWW-Authenticate") != `Basic realm="Discoteca do Homelab"` {
		t.Fatalf("auth required: %d %v", w.Code, w.Header())
	}
	w = call(s, "GET", "/api/health", "", map[string]string{"Authorization": "Basic Y2F0YWxvZzpsb2NhbA=="})
	if jsonResponse(t, w, 200)["ok"] != true {
		t.Fatal("missing health indicator")
	}
}

func TestStatePreservesLegacyDataAndConcurrentSelection(t *testing.T) {
	s, data, _ := testServer(t)
	fixtureFile(t, data, "estado.json", `{"metadata":"old","items":{"alpha":{"selected":true,"extra":2,"albums":{"live":{"selected":false,"status":"salvo"}}}}}`)
	w := call(s, "POST", "/api/item/state", `{"id":"alpha","status":"baixando","notes":"edição","override":true}`, jsonHeader)
	state := stateChild(jsonResponse(t, w, 200), "state")
	if state["selected"] != true || state["status"] != "baixando" || state["notes"] != "edição" || state["override"] != nil {
		t.Fatalf("item state: %+v", state)
	}
	w = call(s, "POST", "/api/album/state", `{"itemId":"alpha","albumKey":"live","selected":true,"notes":"ignored"}`, jsonHeader)
	state = stateChild(jsonResponse(t, w, 200), "state")
	if state["selected"] != true || state["status"] != "salvo" || state["notes"] != nil {
		t.Fatalf("album state: %+v", state)
	}

	var jobs sync.WaitGroup
	for i := range 20 {
		jobs.Go(func() {
			body := fmt.Sprintf(`{"selected":{"item-%d":true}}`, i)
			if got := call(s, "POST", "/api/items/bulk-select", body, jsonHeader); got.Code != 200 {
				t.Errorf("bulk update %d: %d %s", i, got.Code, got.Body)
			}
		})
	}
	jobs.Wait()
	stored := s.state.load()
	items := stateChild(stored, "items")
	if stored["metadata"] != "old" || len(items) != 21 {
		t.Fatalf("stored state lost existing or concurrent data: %+v", stored)
	}
}

func TestPodcastCatalogAndWorkerHandshake(t *testing.T) {
	s, data, music := testServer(t)
	fixtureFile(t, data, "podcast-catalog.json", `{"nerdcast":[
		{"id":"100a","title":"Episódio salvo","number":100,"part":"a","durationSeconds":2},
		{"id":"101","title":"Episódio remoto","durationSeconds":60,"rssBytes":1600},
		{"id":"102","title":"Episódio de vídeo","durationSeconds":2,"rssBytes":9000,"youtubeId":"video"}]}`)
	const localFile = "Podcasts/NerdCast/2026-11-26 - NerdCast 0100a - Edição.mp3"
	fixtureFile(t, music, localFile, "0123456789")
	const jobFile = "podcast-downloads/nerdcast.101.json"

	first := call(s, "GET", "/api/podcasts", "", nil)
	response := jsonResponse(t, first, 200)
	show := response["shows"].([]any)[0].(map[string]any)
	if show["sizeBytes"] != json.Number("33610") || show["sizedCount"] != json.Number("3") || show["sizeEstimated"] != true {
		t.Fatalf("show summary: %+v", show)
	}
	episode := show["episodes"].([]any)[0].(map[string]any)
	if episode["number"] != "100a" || episode["status"] != "ready" || episode["sizeBytes"] != json.Number("10") {
		t.Fatalf("episode: %+v", episode)
	}

	for _, want := range []string{"queued", "downloading"} {
		w := call(s, "POST", "/api/podcasts/download", `{"showId":"nerdcast","episodeId":"101"}`, jsonHeader)
		if jsonResponse(t, w, 202)["status"] != want {
			t.Fatalf("expected status %s, got %s", want, w.Body)
		}
		stored, err := readJSON[podcastJob](filepath.Join(data, jobFile))
		if err != nil || stored.Status != want {
			t.Fatalf("unexpected persisted download job: %+v, %v", stored, err)
		}
		fixtureFile(t, data, jobFile, `{"status":"downloading"}`)
	}

	fixtureFile(t, music, "Podcasts/NerdCast/episode-101.m4a", "finished")
	w := call(s, "POST", "/api/podcasts/download", `{"showId":"nerdcast","episodeId":"101"}`, jsonHeader)
	if jsonResponse(t, w, 200)["audioUrl"] != "/api/podcasts/audio/nerdcast/101" {
		t.Fatalf("ready job response: %s", w.Body)
	}
}

func TestPodcastRanges(t *testing.T) {
	s, data, music := testServer(t)
	fixtureFile(t, data, "podcast-catalog.json", `{"nerdcast":[{"id":"12","title":"Episódio"}]}`)
	fixtureFile(t, music, "Podcasts/NerdCast/2026-11-26 - NerdCast 12 - Edição.mp3", "0123456789")

	for _, tc := range []struct {
		method, input string
		status        int
		content, data string
	}{
		{"GET", "", 200, "", "0123456789"},
		{"GET", "bytes=2-5", 206, "bytes 2-5/10", "2345"},
		{"GET", "bytes=-4", 206, "bytes 6-9/10", "6789"},
		{"HEAD", "bytes=7-", 206, "bytes 7-9/10", ""},
		{"GET", "bytes=10-", 416, "bytes */10", ""},
		{"GET", "bytes=0-1,3-4", 416, "bytes */10", ""},
	} {
		w := call(s, tc.method, "/api/podcasts/audio/nerdcast/12?download=1", "", map[string]string{"Range": tc.input})
		if w.Code != tc.status || w.Body.String() != tc.data || w.Header().Get("Content-Range") != tc.content {
			t.Errorf("%s %q: %d %v %q", tc.method, tc.input, w.Code, w.Header(), w.Body)
		}
		if w.Code < 400 && (!strings.Contains(w.Header().Get("Content-Disposition"), "Edi%C3%A7%C3%A3o.mp3") || w.Header().Get("Content-Type") != "audio/mpeg") {
			t.Errorf("unexpected download headers: %v", w.Header())
		}
	}
}

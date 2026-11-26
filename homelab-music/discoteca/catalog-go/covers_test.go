package catalog

import (
	"context"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
)

func TestCoverStrictVerificationAndAudit(t *testing.T) {
	s, data, _ := testServer(t)
	fixtureFile(t, filepath.Dir(s.scan.catalogPath), "catalogo.json", `{"items":[{"id":"local","artist":"Fixture Artist","title":"Fixture Album"}]}`)
	media := strings.Repeat("x", 2000)
	var calls atomic.Int32
	s.covers.client = &http.Client{Transport: fixtureTransport(func(r *http.Request) (*http.Response, error) {
		calls.Add(1)
		var body string
		switch r.URL.Host {
		case "api.deezer.com":
			body = `{"data":[{"title":"Fixture Album","artist":{"name":"Artist Unrelated"},"cover_xl":"https://fixture.example/wrong"},{"title":"Fixture Album","artist":{"name":"Fixture Artist"},"cover_xl":"https://fixture.example/correct"}]}`
		case "itunes.apple.com":
			body = `{"results":[{"collectionName":"Fixture Album Piano Tribute","artistName":"Fixture Artist","artworkUrl100":"https://fixture.example/tribute"}]}`
		case "fixture.example":
			if r.URL.Path != "/correct" {
				t.Errorf("invalid cover selected: %s", r.URL)
			}
			body = media
		default:
			t.Errorf("unexpected coverage provider: %s", r.URL)
		}
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(body))}, nil
	})}
	w := call(s, "GET", "/api/album-cover?artist=Fixture+Artist&album=Fixture+Album&v=2", "", nil)
	if w.Code != 200 || w.Body.String() != media || w.Header().Get("Cache-Control") != immutable {
		t.Fatalf("album cover: %d %v", w.Code, w.Header())
	}
	before := calls.Load()
	w = call(s, "GET", "/api/album-cover?artist=Fixture+Artist&album=Fixture+Album", "", nil)
	if w.Code != 200 || calls.Load() != before {
		t.Fatalf("cover cache did not hit: %d", w.Code)
	}
	summary, err := s.covers.audit(context.Background())
	if err != nil || summary["itemsVerified"] != 1 || summary["albumsVerified"] != 1 {
		t.Fatalf("audit summary: %v %v", summary, err)
	}
	b, err := os.ReadFile(filepath.Join(data, "covers", "local.jpg"))
	if err != nil || string(b) != media {
		t.Fatalf("main cover audit: %v", err)
	}
	report, err := readJSON[object](filepath.Join(data, "cover_audit.json"))
	if err != nil || stateChild(stateChild(report, "items"), "local")["source"] != "deezer" {
		t.Fatalf("audit persistence %v %v", report, err)
	}
}

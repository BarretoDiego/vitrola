package catalog

import (
	"archive/zip"
	"bytes"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestCatalogUploadPublishesAlbumStateAndTrigger(t *testing.T) {
	s, data, _ := testServer(t)
	s.scan.inboxDir = filepath.Join(data, "inbox")
	var file bytes.Buffer
	z := zip.NewWriter(&file)
	entry, err := z.Create("Disc 1/Track.FLAC")
	if err != nil {
		t.Fatal(err)
	}
	if _, err = io.WriteString(entry, "flac"); err != nil {
		t.Fatal(err)
	}
	if err = z.Close(); err != nil {
		t.Fatal(err)
	}
	req := httptest.NewRequest("POST", "/api/upload?folder=Album&filename=Demo.ZIP&itemId=item", bytes.NewReader(file.Bytes()))
	w := httptest.NewRecorder()
	s.ServeHTTP(w, req)
	if w.Code != 200 {
		t.Fatalf("upload %d %s", w.Code, w.Body)
	}
	if b, err := os.ReadFile(filepath.Join(s.scan.inboxDir, "Album", "Disc 1", "Track.FLAC")); err != nil || string(b) != "flac" {
		t.Fatalf("persisted upload %q %v", b, err)
	}
	if _, err := os.Stat(filepath.Join(s.scan.inboxDir, ".trigger-import")); err != nil {
		t.Fatal(err)
	}
	if got := stateChild(stateChild(s.state.load(), "items"), "item")["status"]; got != "salvo" {
		t.Fatalf("item state %v", got)
	}
	jobs, _ := s.jobs.snapshot()
	if len(jobs) != 1 || jobs[0].Status != "done" || jobs[0].Title != "Demo.ZIP (1 arquivos)" || jobs[0].ItemID != "item" {
		t.Fatalf("upload job %+v", jobs)
	}
}

func TestCatalogDirectDownloadsBeforeMarkingItemSaved(t *testing.T) {
	s, data, _ := testServer(t)
	s.scan.inboxDir = filepath.Join(data, "inbox")
	s.transfers.client = &http.Client{Transport: fixtureTransport(func(r *http.Request) (*http.Response, error) {
		if r.URL.Host != "1.1.1.1" || r.URL.Path != "/track.flac" {
			t.Errorf("unexpected transfer destination %s", r.URL)
		}
		if state := stateChild(stateChild(s.state.load(), "items"), "item")["status"]; state != "baixando" {
			t.Errorf("missing downloading state: %v", state)
		}
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader("media"))}, nil
	})}
	w := call(s, "POST", "/api/direct", `{"url":"https://1.1.1.1/track.flac","folder":"Album","itemId":"item"}`, jsonHeader)
	if job := stateChild(jsonResponse(t, w, 202), "job"); job["kind"] != "direct" || job["status"] != "running" {
		t.Fatalf("accepted job %s", w.Body)
	}
	for deadline := time.Now().Add(3 * time.Second); time.Now().Before(deadline); {
		jobs, _ := s.jobs.snapshot()
		if len(jobs) > 0 && jobs[0].Status == "done" {
			if b, err := os.ReadFile(filepath.Join(s.scan.inboxDir, "Album", "track.flac")); err != nil || string(b) != "media" {
				t.Fatalf("downloaded %q %v", b, err)
			}
			if state := stateChild(stateChild(s.state.load(), "items"), "item")["status"]; state != "salvo" {
				t.Fatalf("final state %v", state)
			}
			return
		}
		time.Sleep(time.Millisecond)
	}
	t.Fatal("direct job did not finish")
}

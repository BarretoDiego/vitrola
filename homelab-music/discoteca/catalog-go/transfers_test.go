package catalog

import (
	"archive/zip"
	"bytes"
	"encoding/json"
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

func TestCatalogDirectReportsProgressWhileDownloadIsOpen(t *testing.T) {
	for _, scenario := range []struct {
		name     string
		length   int64
		total    json.Number
		progress any
	}{
		{name: "known size", length: 10, total: "10", progress: json.Number("0.5")},
		{name: "unknown size", length: -1, total: "0"},
	} {
		t.Run(scenario.name, func(t *testing.T) {
			s, data, _ := testServer(t)
			s.scan.inboxDir = filepath.Join(data, "inbox")
			reader, writer := io.Pipe()
			t.Cleanup(func() {
				_ = reader.Close()
				_ = writer.Close()
			})
			s.transfers.client = &http.Client{Transport: fixtureTransport(func(r *http.Request) (*http.Response, error) {
				return &http.Response{StatusCode: http.StatusOK, ContentLength: scenario.length, Body: reader}, nil
			})}
			request := `{"url":"https://1.1.1.1/track.flac","folder":"Artist - Album","itemId":"item","albumKey":"album"}`
			init := jsonResponse(t, call(s, "POST", "/api/direct", request, jsonHeader), http.StatusAccepted)
			if stateChild(init, "job")["albumKey"] != "album" {
				t.Fatalf("accepted: %v", init)
			}

			wrote := make(chan error, 1)
			go func() {
				_, err := io.WriteString(writer, "media")
				wrote <- err
			}()
			select {
			case err := <-wrote:
				if err != nil {
					t.Fatal(err)
				}
			case <-time.After(3 * time.Second):
				t.Fatal("fixture media was not read")
			}

			getJob := func() object {
				jobs := jsonResponse(t, call(s, "GET", "/api/jobs", "", nil), http.StatusOK)
				return asObjects(jobs["jobs"])[0]
			}
			var progress object
			for deadline := time.Now().Add(3 * time.Second); time.Now().Before(deadline); {
				progress = getJob()
				if _, reported := progress["progress"]; reported {
					break
				}
				time.Sleep(time.Millisecond)
			}
			fraction, reported := progress["progress"]
			if !reported || fraction != scenario.progress || progress["status"] != "running" ||
				progress["receivedBytes"] != json.Number("5") || progress["totalBytes"] != scenario.total {
				t.Fatalf("in-flight progress: %v", progress)
			}
			albumStatus := stateChild(stateChild(stateChild(stateChild(s.state.load(), "items"), "item"), "albums"), "album")
			if albumStatus["status"] != "baixando" {
				t.Fatalf("in-flight album state: %v", albumStatus)
			}

			if _, err := io.WriteString(writer, "media"); err != nil {
				t.Fatal(err)
			}
			if err := writer.Close(); err != nil {
				t.Fatal(err)
			}
			for deadline := time.Now().Add(3 * time.Second); time.Now().Before(deadline); {
				job := getJob()
				if job["status"] == "done" && job["totalBytes"] == json.Number("10") && positiveNumber(job["progress"]) == 1 {
					return
				}
				time.Sleep(time.Millisecond)
			}
			t.Fatalf("download did not finish: %v", getJob())
		})
	}
}

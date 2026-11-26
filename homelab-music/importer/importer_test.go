package main

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"
)

type roundTripper func(*http.Request) (*http.Response, error)

func (fn roundTripper) RoundTrip(r *http.Request) (*http.Response, error) { return fn(r) }

func newImporter(t *testing.T) *importer {
	t.Helper()
	inbox, err := os.OpenRoot(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = inbox.Close() })
	return &importer{inbox: inbox}
}

func call(s *importer, method, target string, body io.Reader, user, password string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(method, target, body)
	if user != "" {
		req.SetBasicAuth(user, password)
	}
	w := httptest.NewRecorder()
	s.serveHTTP(w, req)
	return w
}

func readFile(t *testing.T, s *importer, name string) string {
	t.Helper()
	body, err := s.inbox.ReadFile(name)
	if err != nil {
		t.Fatal(err)
	}
	return string(body)
}

func TestHTTPAuthPageAndHealth(t *testing.T) {
	s := newImporter(t)
	s.requireAuth = true
	s.user, s.pass = "tester", "local"
	for _, method := range []string{http.MethodGet, http.MethodHead} {
		w := call(s, method, "/", nil, "", "")
		if w.Code != http.StatusUnauthorized || w.Header().Get("WWW-Authenticate") != `Basic realm="Homelab Music Importer"` {
			t.Fatalf("unauthenticated %s: status=%d, headers=%v", method, w.Code, w.Header())
		}
	}
	for _, target := range []string{"/", "/index.html"} {
		w := call(s, http.MethodGet, target, nil, "tester", "local")
		if w.Code != http.StatusOK || !bytes.Equal(indexHTML, w.Body.Bytes()) {
			t.Fatalf("GET %s: status=%d", target, w.Code)
		}
	}
	w := call(s, http.MethodGet, "/api/health", nil, "tester", "local")
	if w.Code != http.StatusOK || w.Body.String() != `{"ok":true}` {
		t.Fatalf("health: %d %s", w.Code, w.Body)
	}
}

func TestUploadAndStatus(t *testing.T) {
	s := newImporter(t)
	w := call(s, http.MethodPost, "/api/upload?filename=track.flac&folder=Album", strings.NewReader("flac fixture"), "", "")
	if w.Code != http.StatusOK || readFile(t, s, "Album/track.flac") != "flac fixture" {
		t.Fatalf("upload: %d %s", w.Code, w.Body)
	}
	if readFile(t, s, ".trigger-import") == "" {
		t.Fatal("missing Beets trigger timestamp")
	}
	if err := s.inbox.WriteFile(".import-status.log", []byte(strings.Repeat("á", 4001)+"done"), 0600); err != nil {
		t.Fatal(err)
	}
	w = call(s, http.MethodGet, "/api/status", nil, "", "")
	var status struct {
		Jobs []job
		Log  string `json:"import_log"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &status); err != nil {
		t.Fatal(err)
	}
	if len(status.Jobs) != 1 || status.Jobs[0].Status != "done" || status.Jobs[0].Title != "track.flac" {
		t.Fatalf("jobs: %+v", status.Jobs)
	}
	if !strings.HasSuffix(status.Log, "done") || len([]rune(status.Log)) != 4000 {
		t.Fatalf("unexpected import log length and suffix")
	}
}

func zipFixture(t *testing.T, filename string) *bytes.Reader {
	t.Helper()
	var archive bytes.Buffer
	writer := zip.NewWriter(&archive)
	entry, err := writer.Create(filename)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := io.WriteString(entry, "track content"); err != nil {
		t.Fatal(err)
	}
	if err := writer.Close(); err != nil {
		t.Fatal(err)
	}
	return bytes.NewReader(archive.Bytes())
}

func TestUploadZIP(t *testing.T) {
	s := newImporter(t)
	w := call(s, http.MethodPost, "/api/upload?filename=Archive.ZIP", zipFixture(t, "Disc 1/track.flac"), "", "")
	if w.Code != http.StatusOK || readFile(t, s, "Archive/Disc 1/track.flac") != "track content" {
		t.Fatalf("upload: %d %s", w.Code, w.Body)
	}
	entries, err := os.ReadDir(s.inbox.Name())
	if err != nil || len(entries) != 2 {
		t.Fatalf("staging remnants: %v, error=%v", entries, err)
	}
}

func waitForJob(t *testing.T, s *importer, title string) job {
	t.Helper()
	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		jobs, _ := s.status()
		for _, current := range jobs {
			if current.Title == title && current.Status != "running" {
				return current
			}
		}
		time.Sleep(time.Millisecond)
	}
	t.Fatalf("job %q did not finish", title)
	return job{}
}

func TestInternetArchiveSearchAndDownload(t *testing.T) {
	s := newImporter(t)
	s.client = &http.Client{Transport: roundTripper(func(r *http.Request) (*http.Response, error) {
		var body string
		code := http.StatusOK
		switch r.URL.Path {
		case "/advancedsearch.php":
			if !strings.Contains(r.URL.Query().Get("q"), "mediatype:(audio)") || r.Header.Get("User-Agent") != userAgent {
				t.Errorf("unexpected search request: %v", r)
			}
			body = `{"response":{"docs":[{"identifier":"item","creator":["a","b","c"],"date":"2000-02-03T00:00","downloads":12}]}}`
		case "/metadata/item":
			body = `{"files":[{"name":"cover.png"},{"name":"Disc 1/track.flac","source":"original"},{"name":"derivative.flac","source":"derivative"}]}`
		case "/download/item/cover.png":
			body = "cover fixture"
		case "/download/item/Disc 1/track.flac":
			body = "flac fixture"
		default:
			t.Errorf("unexpected path %q", r.URL.Path)
			code = http.StatusNotFound
		}
		return &http.Response{StatusCode: code, Body: io.NopCloser(strings.NewReader(body)), ContentLength: int64(len(body))}, nil
	})}
	w := call(s, http.MethodGet, "/api/ia/search?q=jazz", nil, "", "")
	var results struct{ Items []map[string]any }
	if err := json.Unmarshal(w.Body.Bytes(), &results); err != nil {
		t.Fatal(err)
	}
	if w.Code != http.StatusOK || len(results.Items) != 1 || results.Items[0]["creator"] != "a, b" || results.Items[0]["date"] != "2000-02-03" {
		t.Fatalf("search: %d %s", w.Code, w.Body)
	}
	w = call(s, http.MethodPost, "/api/ia/download", strings.NewReader(`{"identifier":"item","title":"Album"}`), "", "")
	if w.Code != http.StatusAccepted {
		t.Fatalf("download acceptance: %d %s", w.Code, w.Body)
	}
	if result := waitForJob(t, s, "Album"); result.Status != "done" {
		t.Fatalf("download job: %+v", result)
	}
	for name, want := range map[string]string{"track.flac": "flac fixture", "cover.jpg": "cover fixture"} {
		if got := readFile(t, s, "Album_item/"+name); got != want {
			t.Fatalf("%s: got %q want %q", name, got, want)
		}
	}
}

func TestFailedRemoteDoesNotPublishOrTrigger(t *testing.T) {
	s := newImporter(t)
	s.client = &http.Client{Transport: roundTripper(func(*http.Request) (*http.Response, error) {
		return &http.Response{StatusCode: 503, Status: "503 Service Unavailable", Body: io.NopCloser(strings.NewReader(""))}, nil
	})}
	w := call(s, http.MethodPost, "/api/direct", strings.NewReader(`{"url":"https://1.1.1.1/track.flac","name":"album"}`), "", "")
	if w.Code != http.StatusAccepted {
		t.Fatalf("direct acceptance: %d %s", w.Code, w.Body)
	}
	if result := waitForJob(t, s, "album"); result.Status != "error" || !strings.Contains(result.Detail, "503") {
		t.Fatalf("download job: %+v", result)
	}
	entries, err := os.ReadDir(s.inbox.Name())
	if err != nil || len(entries) != 0 {
		t.Fatalf("unexpected effects: %v, error=%v", entries, err)
	}
}

func TestInvalidZIPLeavesNoImport(t *testing.T) {
	s := newImporter(t)
	w := call(s, http.MethodPost, "/api/upload?filename=bad.zip", strings.NewReader("invalid archive"), "", "")
	if w.Code != http.StatusBadRequest {
		t.Fatalf("invalid zip: %d %s", w.Code, w.Body)
	}
	entries, err := os.ReadDir(s.inbox.Name())
	if err != nil || len(entries) != 0 {
		t.Fatalf("failed upload leftovers: %v, error=%v", entries, err)
	}
}

func TestDirectDownload(t *testing.T) {
	s := newImporter(t)
	s.client = &http.Client{Transport: roundTripper(func(r *http.Request) (*http.Response, error) {
		const data = "example flac"
		if got := r.URL.String(); got != "https://1.1.1.1/song.flac?key=fixture" {
			t.Errorf("unexpected URL %s", got)
		}
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(data)), ContentLength: int64(len(data))}, nil
	})}
	w := call(s, http.MethodPost, "/api/direct", strings.NewReader(`{"url":"https://1.1.1.1/song.flac?key=fixture","name":"album"}`), "", "")
	if w.Code != http.StatusAccepted {
		t.Fatalf("direct acceptance: %d %s", w.Code, w.Body)
	}
	if result := waitForJob(t, s, "album"); result.Status != "done" {
		t.Fatalf("download job: %+v", result)
	}
	if got := readFile(t, s, "album/song.flac"); got != "example flac" {
		t.Fatalf("downloaded payload: %q", got)
	}
	if readFile(t, s, ".trigger-import") == "" {
		t.Fatal("missing trigger")
	}
}

func TestIdleDownloadCancelsBlockedRead(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	pipe, writer := io.Pipe()
	defer pipe.Close()
	go func() {
		<-ctx.Done()
		_ = writer.CloseWithError(ctx.Err())
	}()
	reader := &idleReader{source: pipe, timeout: 10 * time.Millisecond, cancel: cancel}
	if _, err := reader.Read(make([]byte, 1)); !errors.Is(err, context.Canceled) {
		t.Fatalf("blocked read: got %v, want context cancellation", err)
	}
}

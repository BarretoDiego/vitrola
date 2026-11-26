//go:build integration

package catalog

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"
)

const legacyDownloadFixture = `
import http.server
import io
import urllib.error
import urllib.parse

import server

def fixture_download(request, **options):
    path = urllib.parse.urlparse(request.full_url).path
    if path == "/missing.flac":
        raise urllib.error.HTTPError(request.full_url, 404, "Not Found", {}, None)
    response = io.BytesIO(b"media")
    response.headers = {"Content-Length": "5"} if path == "/known.flac" else {}
    return response

server.urllib.request.urlopen = fixture_download
with http.server.ThreadingHTTPServer(("127.0.0.1", 0), server.DiscotecaHandler) as httpd:
    print(httpd.server_port, flush=True)
    httpd.serve_forever()
`

func TestDirectDownloadLegacyHTTPParity(t *testing.T) {
	legacy := t.TempDir()
	current := t.TempDir()
	legacyBase := startLegacyDownloadServer(t, legacy)
	goHandler := newServer("..", current, current, "catalog", "fixture-only", true)
	goHandler.scan.inboxDir = filepath.Join(current, "inbox")
	goHandler.transfers.client = &http.Client{Transport: fixtureTransport(func(r *http.Request) (*http.Response, error) {
		response := &http.Response{StatusCode: http.StatusOK, ContentLength: -1, Body: io.NopCloser(strings.NewReader("media"))}
		switch r.URL.Path {
		case "/known.flac":
			response.ContentLength = 5
		case "/missing.flac":
			response.StatusCode = http.StatusNotFound
		}
		return response, nil
	})}
	goServer := httptest.NewServer(goHandler)
	t.Cleanup(goServer.Close)

	for _, base := range []string{legacyBase, goServer.URL} {
		status, health := directFixtureRequest(t, base, http.MethodGet, "/healthz", nil, false)
		if status != http.StatusOK || health["ok"] != true {
			t.Fatalf("public health: %d, %v", status, health)
		}
		status, _ = directFixtureRequest(t, base, http.MethodGet, "/api/jobs", nil, false)
		if status != http.StatusUnauthorized {
			t.Fatalf("protected jobs: %d", status)
		}
		status, invalid := directFixtureRequest(t, base, http.MethodPost, "/api/direct", object{"albumKey": "album"}, true)
		if status != http.StatusBadRequest || invalid["error"] != "albumKey exige itemId" {
			t.Fatalf("album without item: %d, %v", status, invalid)
		}
	}

	for _, scenario := range []struct {
		name, filename, itemID, albumKey, wantStatus, wantJob string
	}{
		{name: "known album size", filename: "known.flac", itemID: "known", albumKey: "album", wantStatus: "baixando", wantJob: "done"},
		{name: "unknown album size", filename: "unknown.flac", itemID: "unknown", albumKey: "album", wantStatus: "baixando", wantJob: "done"},
		{name: "album failure", filename: "missing.flac", itemID: "failure", albumKey: "album", wantStatus: "a_baixar", wantJob: "error"},
		{name: "legacy item request", filename: "known.flac", itemID: "item", wantStatus: "salvo", wantJob: "done"},
	} {
		t.Run(scenario.name, func(t *testing.T) {
			const folder = "Artista - Album"
			payload := object{"url": "https://1.1.1.1/" + scenario.filename, "itemId": scenario.itemID, "folder": folder}
			if scenario.albumKey != "" {
				payload["albumKey"] = scenario.albumKey
			}
			var results []object
			for _, fixture := range []struct{ base, dir string }{{legacyBase, legacy}, {goServer.URL, current}} {
				status, accepted := directFixtureRequest(t, fixture.base, http.MethodPost, "/api/direct", payload, true)
				if status != http.StatusAccepted || accepted["ok"] != true {
					t.Fatalf("enqueue: %d, %v", status, accepted)
				}
				job := waitForLegacyComparableJob(t, fixture.base, stringValue(stateChild(accepted, "job")["id"]))
				if job["status"] != scenario.wantJob {
					t.Fatalf("finished job: %v", job)
				}
				if scenario.wantJob == "done" {
					if job["receivedBytes"] != json.Number("5") || job["totalBytes"] != json.Number("5") || positiveNumber(job["progress"]) != 1 {
						t.Fatalf("finished progress: %v", job)
					}
					// Python encodes the completed fraction as 1.0, Go as 1.
					job["progress"] = positiveNumber(job["progress"])
					path := filepath.Join(fixture.dir, "inbox", folder, scenario.filename)
					content, err := os.ReadFile(path)
					if err != nil || string(content) != "media" {
						t.Fatalf("download output %q: %v", content, err)
					}
					if _, err = os.Stat(filepath.Join(fixture.dir, "inbox", ".trigger-import")); err != nil {
						t.Fatal(err)
					}
				}
				document, err := readJSON[object](filepath.Join(fixture.dir, "estado.json"))
				if err != nil {
					t.Fatal(err)
				}
				state := stateChild(stateChild(document, "items"), scenario.itemID)
				if scenario.albumKey != "" {
					if state["status"] != nil {
						t.Fatalf("album download changed the item state: %v", state)
					}
					state = stateChild(stateChild(state, "albums"), scenario.albumKey)
				}
				if state["status"] != scenario.wantStatus {
					t.Fatalf("persisted state: %v", state)
				}
				results = append(results, job)
			}
			if !reflect.DeepEqual(results[0], results[1]) {
				t.Fatalf("legacy job %+v differs from Go %+v", results[0], results[1])
			}
		})
	}
}

func startLegacyDownloadServer(t *testing.T, data string) string {
	t.Helper()
	fixtureFile(t, data, filepath.Join("inbox", ".keep"), "")
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	t.Cleanup(cancel)
	cmd := exec.CommandContext(ctx, "python3", "-u", "-c", legacyDownloadFixture)
	cmd.Dir = ".."
	cmd.Env = append(os.Environ(),
		"PYTHONDONTWRITEBYTECODE=1", "DATA_DIR="+data, "INBOX_DIR="+filepath.Join(data, "inbox"),
		"REQUIRE_AUTH=true", "NAVIDROME_ADMIN_USER=catalog", "NAVIDROME_ADMIN_PASS=fixture-only",
	)
	cmd.Stderr = os.Stderr
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		t.Fatal(err)
	}
	if err = cmd.Start(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		cancel()
		_ = cmd.Wait()
	})
	port, err := bufio.NewReader(stdout).ReadString('\n')
	if err != nil {
		t.Fatalf("legacy server startup: %v", err)
	}
	return "http://127.0.0.1:" + strings.TrimSpace(port)
}

func directFixtureRequest(t *testing.T, base, method, route string, payload object, auth bool) (int, object) {
	t.Helper()
	var body io.Reader
	if payload != nil {
		raw, err := json.Marshal(payload)
		if err != nil {
			t.Fatal(err)
		}
		body = bytes.NewReader(raw)
	}
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, method, base+route, body)
	if err != nil {
		t.Fatal(err)
	}
	if auth {
		req.SetBasicAuth("catalog", "fixture-only")
	}
	if payload != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	response, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	raw, err := io.ReadAll(response.Body)
	if err != nil {
		t.Fatal(err)
	}
	if len(raw) == 0 {
		return response.StatusCode, nil
	}
	decoded, err := decodeObject(raw)
	if err != nil {
		t.Fatal(err)
	}
	return response.StatusCode, decoded
}

func waitForLegacyComparableJob(t *testing.T, base, id string) object {
	t.Helper()
	if id == "" {
		t.Fatal("missing accepted job identifier")
	}
	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		code, body := directFixtureRequest(t, base, http.MethodGet, "/api/jobs", nil, true)
		if code != http.StatusOK {
			t.Fatalf("job list: %d, %v", code, body)
		}
		for _, job := range asObjects(body["jobs"]) {
			if job["id"] == id && job["status"] != "running" {
				delete(job, "id")
				delete(job, "startedAt")
				return job
			}
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatal("download did not reach a terminal state")
	return nil
}

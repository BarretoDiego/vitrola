package catalog

import (
	"bytes"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func mockPlayback(t *testing.T, s *server, upstream http.HandlerFunc) {
	t.Helper()
	mock := httptest.NewServer(upstream)
	t.Cleanup(mock.Close)
	nd := &navidrome{base: mock.URL, user: "fixture", pass: "fixture", client: mock.Client()}
	s.playback.navidrome = nd
	s.tracks.navidrome = nd
}

func TestLibraryAudioLocalAndFallback(t *testing.T) {
	s, _, music := testServer(t)
	fixtureFile(t, music, "Artist/track.flac", "music demo")
	var lookups, streams atomic.Int32
	mockPlayback(t, s, func(w http.ResponseWriter, r *http.Request) {
		q := r.URL.Query()
		switch r.URL.Path {
		case "/rest/getSong.view":
			lookups.Add(1)
			fmt.Fprintf(w, `{"subsonic-response":{"song":{"id":%q,"path":"/music/Artist/track.flac"}}}`, q.Get("id"))
		case "/rest/stream.view":
			streams.Add(1)
			if q.Get("format") != "raw" || r.Header.Get("Range") != "bytes=6-9" {
				t.Errorf("fallback request: %v %v", q, r.Header)
			}
			w.Header().Set("Content-Type", "audio/flac")
			w.Header().Set("Content-Range", "bytes 6-9/10")
			w.Header().Set("Accept-Ranges", "bytes")
			w.WriteHeader(http.StatusPartialContent)
			fmt.Fprint(w, "demo")
		default:
			t.Errorf("unexpected upstream operation %s", r.URL.Path)
		}
	})
	input := map[string]string{"Range": "bytes=6-9"}
	w := call(s, "GET", "/api/music/audio/song", "", input)
	if w.Code != 206 || w.Body.String() != "demo" || w.Header().Get("Content-Range") != "bytes 6-9/10" || streams.Load() != 0 {
		t.Fatalf("local playback: %d %v %s", w.Code, w.Header(), w.Body)
	}
	if err := os.Remove(filepath.Join(music, "Artist", "track.flac")); err != nil {
		t.Fatal(err)
	}
	w = call(s, "GET", "/api/music/audio/song", "", input)
	if w.Code != 206 || w.Body.String() != "demo" || w.Header().Get("Content-Range") != "bytes 6-9/10" ||
		streams.Load() != 1 || lookups.Load() != 2 {
		t.Fatalf("fallback: %d %v %s, upstream gets %d streams %d", w.Code, w.Header(), w.Body, lookups.Load(), streams.Load())
	}
}

func TestTranscodeStartsStreamingAndCacheServesRange(t *testing.T) {
	s, data, _ := testServer(t)
	resume := make(chan struct{})
	defer func() {
		select {
		case <-resume:
		default:
			close(resume)
		}
	}()
	payload := bytes.Repeat([]byte("12345678"), 2048)
	var encodes atomic.Int32
	mockPlayback(t, s, func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/rest/stream.view" || r.URL.Query().Get("format") != "opus" || r.URL.Query().Get("maxBitRate") != "320" {
			t.Errorf("transcode request: %v", r.URL)
			http.NotFound(w, r)
			return
		}
		encodes.Add(1)
		w.Header().Set("Content-Type", "audio/ogg")
		fmt.Fprintf(w, "%s", payload[:2048])
		w.(http.Flusher).Flush()
		<-resume
		_, _ = w.Write(payload[2048:])
	})
	stream := httptest.NewServer(s)
	t.Cleanup(stream.Close)
	req, err := http.NewRequest("GET", stream.URL+"/api/music/stream/song?format=opus&maxBitRate=520", nil)
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("Range", "bytes=0-")
	client := stream.Client()
	client.Timeout = 3 * time.Second
	resp, err := client.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 || resp.Header.Get("Accept-Ranges") != "none" || resp.Header.Get("Content-Type") != "audio/ogg" {
		t.Fatalf("first play %d %v", resp.StatusCode, resp.Header)
	}
	first := make([]byte, 2048)
	if _, err := io.ReadFull(resp.Body, first); err != nil || !bytes.Equal(first, payload[:2048]) {
		t.Fatalf("expected data before upstream closed: %v", err)
	}
	close(resume)
	rest, err := io.ReadAll(resp.Body)
	if err != nil || !bytes.Equal(rest, payload[2048:]) {
		t.Fatalf("streamed tail %d, err=%v", len(rest), err)
	}
	w := call(s, "GET", "/api/music/stream/song?format=opus&maxBitRate=520", "", map[string]string{"Range": "bytes=2-5"})
	if w.Code != 206 || w.Body.String() != "3456" || !strings.HasPrefix(w.Header().Get("Content-Range"), "bytes 2-5/") || encodes.Load() != 1 {
		t.Fatalf("cache range %d %v %s, count=%d", w.Code, w.Header(), w.Body, encodes.Load())
	}
	stored, err := os.ReadFile(filepath.Join(data, "stream-cache", "song.opus320.ogg"))
	if err != nil || !bytes.Equal(stored, payload) {
		t.Fatalf("cached data mismatch %v", err)
	}
}

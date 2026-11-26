package main

import (
	"crypto/rand"
	"crypto/subtle"
	_ "embed"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"
)

//go:embed index.html
var indexHTML []byte

var invalidName = regexp.MustCompile(`[^A-Za-z0-9._\- ()\[\]]+`)

type job struct {
	ID        string `json:"id"`
	Kind      string `json:"kind"`
	Title     string `json:"title"`
	Status    string `json:"status"`
	Detail    string `json:"detail"`
	StartedAt string `json:"started_at"`
}

type importer struct {
	inbox       *os.Root
	client      *http.Client
	user, pass  string
	requireAuth bool

	mu   sync.Mutex
	jobs []*job
}

func safeName(name, fallback string) string {
	cleaned := strings.Trim(invalidName.ReplaceAllString(name, "_"), " .")
	if cleaned == "" {
		return fallback
	}
	return cleaned[:min(len(cleaned), 120)]
}

func randomID() string {
	var bytes [4]byte
	_, _ = rand.Read(bytes[:])
	return hex.EncodeToString(bytes[:])
}

func (s *importer) addJob(kind, title, status string) *job {
	next := &job{
		ID: randomID(), Kind: kind, Title: title, Status: status,
		Detail: "Iniciando...", StartedAt: time.Now().Format("15:04:05"),
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.jobs = append([]*job{next}, s.jobs...)
	s.jobs = s.jobs[:min(len(s.jobs), 25)]
	return next
}

func (s *importer) updateJob(current *job, status, detail string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	current.Status = status
	current.Detail = detail
}

func (s *importer) trigger() error {
	stamp := strconv.FormatFloat(float64(time.Now().UnixNano())/1e9, 'f', -1, 64)
	return s.inbox.WriteFile(".trigger-import", []byte(stamp+"\n"), 0666)
}

func (s *importer) status() ([]job, string) {
	s.mu.Lock()
	jobs := make([]job, 0, len(s.jobs))
	for _, current := range s.jobs {
		jobs = append(jobs, *current)
	}
	s.mu.Unlock()
	f, err := s.inbox.Open(".import-status.log")
	if err != nil {
		return jobs, "Sem importações registradas ainda."
	}
	defer f.Close()
	if st, err := f.Stat(); err != nil || !st.Mode().IsRegular() {
		return jobs, ""
	} else if st.Size() > 16003 {
		_, _ = f.Seek(-16003, io.SeekEnd)
	}
	raw, _ := io.ReadAll(io.LimitReader(f, 16003))
	logText := []rune(strings.ToValidUTF8(string(raw), "\uFFFD"))
	return jobs, string(logText[max(0, len(logText)-4000):])
}

type response map[string]any

func sendJSON(w http.ResponseWriter, status int, payload response) {
	data, err := json.Marshal(payload)
	if err != nil {
		http.Error(w, "internal error", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Content-Length", strconv.Itoa(len(data)))
	w.WriteHeader(status)
	_, _ = w.Write(data)
}

func (s *importer) serveHTTP(w http.ResponseWriter, r *http.Request) {
	user, pass, ok := r.BasicAuth()
	if s.requireAuth && s.pass != "" &&
		(!ok || subtle.ConstantTimeCompare([]byte(s.user), []byte(user))&
			subtle.ConstantTimeCompare([]byte(s.pass), []byte(pass)) != 1) {
		w.Header().Set("WWW-Authenticate", `Basic realm="Homelab Music Importer"`)
		w.WriteHeader(http.StatusUnauthorized)
		return
	}
	if r.Method == http.MethodHead {
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.WriteHeader(http.StatusOK)
		return
	}
	switch r.Method + " " + r.URL.Path {
	case "GET /", "GET /index.html":
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.Header().Set("Content-Length", strconv.Itoa(len(indexHTML)))
		_, _ = w.Write(indexHTML)
	case "GET /api/health":
		sendJSON(w, http.StatusOK, response{"ok": true})
	case "GET /api/status":
		jobs, logText := s.status()
		sendJSON(w, http.StatusOK, response{"jobs": jobs, "import_log": logText})
	case "GET /api/ia/search":
		items, err := s.search(r.Context(), r.URL.Query().Get("q"))
		if err != nil {
			sendJSON(w, http.StatusBadGateway, response{"items": []any{}, "error": err.Error()})
			return
		}
		sendJSON(w, http.StatusOK, response{"items": items})
	case "POST /api/upload":
		s.upload(w, r)
	case "POST /api/ia/download", "POST /api/direct":
		s.enqueue(w, r)
	case "POST /api/trigger":
		if err := s.trigger(); err != nil {
			sendJSON(w, http.StatusInternalServerError, response{"error": err.Error()})
			return
		}
		sendJSON(w, http.StatusOK, response{"ok": true})
	default:
		sendJSON(w, http.StatusNotFound, response{"error": "not found"})
	}
}

func (s *importer) enqueue(w http.ResponseWriter, r *http.Request) {
	var body map[string]string
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20)).Decode(&body); err != nil {
		body = nil
	}
	var kind, title string
	var work func(*job) error
	if r.URL.Path == "/api/ia/download" {
		id := strings.TrimSpace(body["identifier"])
		if id == "" {
			sendJSON(w, http.StatusBadRequest, response{"error": "identifier obrigatorio"})
			return
		}
		title = id
		if provided, ok := body["title"]; ok {
			title = strings.TrimSpace(provided)
		}
		kind = "internet-archive"
		work = func(current *job) error { return s.downloadAlbum(current, id, title) }
	} else {
		rawURL := strings.TrimSpace(body["url"])
		parsed, err := parsePublicURL(rawURL)
		if err == nil {
			_, err = publicIPs(r.Context(), parsed.Hostname())
		}
		if err != nil {
			sendJSON(w, http.StatusBadRequest, response{"error": err.Error()})
			return
		}
		name := strings.TrimSpace(body["name"])
		title = name
		if title == "" {
			chars := []rune(rawURL)
			title = string(chars[:min(len(chars), 60)])
		}
		kind = "direct-url"
		work = func(current *job) error { return s.downloadDirect(current, parsed, name) }
	}
	current := s.addJob(kind, title, "running")
	initial := *current
	go func() {
		if err := work(current); err != nil {
			s.updateJob(current, "error", err.Error())
		}
	}()
	sendJSON(w, http.StatusAccepted, response{"ok": true, "job": initial})
}

func env(key, fallback string) string {
	if value, ok := os.LookupEnv(key); ok {
		return value
	}
	return fallback
}

func run() error {
	inboxPath := env("INBOX_DIR", "/inbox")
	if err := os.MkdirAll(inboxPath, 0777); err != nil {
		return err
	}
	inbox, err := os.OpenRoot(inboxPath)
	if err != nil {
		return err
	}
	defer inbox.Close()
	s := importer{
		inbox: inbox, client: publicClient(), user: env("IMPORTER_USER", "diego"),
		pass: env("IMPORTER_PASS", ""), requireAuth: strings.EqualFold(env("REQUIRE_AUTH", "false"), "true"),
	}
	server := http.Server{
		Addr: "0.0.0.0:" + env("IMPORTER_PORT", "8474"), Handler: http.HandlerFunc(s.serveHTTP),
		ReadHeaderTimeout: 10 * time.Second,
	}
	log.Printf("Homelab Music Importer listening on %s (inbox=%s)", server.Addr, inboxPath)
	return server.ListenAndServe()
}

func main() {
	if err := run(); err != nil {
		log.Fatal(fmt.Errorf("music importer: %w", err))
	}
}

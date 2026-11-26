package catalog

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

type transfers struct {
	scan   *scanner
	state  *catalogState
	jobs   *jobList
	client *http.Client
}

func safeFileStem(name, fallback string) string {
	clean := strings.Trim(safeCoverChars.ReplaceAllString(name, "_"), " .")
	if clean == "" {
		return fallback
	}
	return clean[:min(120, len(clean))]
}

func (s *transfers) inbox() (*inboxFiles, error) {
	if err := os.MkdirAll(s.scan.inboxDir, 0777); err != nil {
		return nil, err
	}
	root, err := os.OpenRoot(s.scan.inboxDir)
	if err != nil {
		return nil, err
	}
	return &inboxFiles{root}, nil
}

func (s *transfers) trigger() error {
	inbox, err := s.inbox()
	if err != nil {
		return err
	}
	defer inbox.inbox.Close()
	epoch := float64(time.Now().UnixNano()) / 1e9
	return inbox.writeFile(".trigger-import", strings.NewReader(strconv.FormatFloat(epoch, 'f', -1, 64)+"\n"))
}

func (s *transfers) serveTrigger(w http.ResponseWriter, r *http.Request) {
	if err := s.trigger(); err != nil {
		sendJSON(w, r, http.StatusServiceUnavailable, object{"error": "Não foi possível acionar a importação."})
		return
	}
	sendJSON(w, r, http.StatusOK, object{"ok": true})
}

func (s *transfers) upload(w http.ResponseWriter, r *http.Request) {
	query := r.URL.Query()
	filename := safeFileStem(queryText(query, "filename", "upload.flac"), "upload.flac")
	folder := safeFileStem(queryText(query, "folder", ""), "")
	itemID := strings.TrimSpace(queryText(query, "itemId", ""))
	inbox, err := s.inbox()
	if err != nil {
		sendJSON(w, r, http.StatusServiceUnavailable, object{"error": "Pasta de importação indisponível."})
		return
	}
	defer inbox.inbox.Close()
	dest := filepath.Join(folder, filename)
	writeZIP := strings.HasSuffix(strings.ToLower(filename), ".zip")
	if writeZIP {
		dest = ".up_" + secureHex(3) + "_" + filename
		defer inbox.inbox.Remove(dest)
	}
	if err = inbox.writeFile(dest, r.Body); err != nil {
		sendJSON(w, r, http.StatusServiceUnavailable, object{"error": "Não foi possível gravar o envio."})
		return
	}
	title := filename
	detail := filename + " enviado → Beets + Navidrome acionados!"
	if writeZIP {
		album := folder
		if album == "" {
			album = safeFileStem(strings.TrimSuffix(filename, filepath.Ext(filename)), "album")
		}
		count, err := inbox.extractZIP(dest, album)
		if err != nil {
			sendJSON(w, r, http.StatusBadRequest, object{"error": err.Error()})
			return
		}
		title = fmt.Sprintf("%s (%d arquivos)", filename, count)
		detail = fmt.Sprintf("ZIP extraido (%d arquivos) → Beets + Navidrome acionados!", count)
	}
	job, _ := s.jobs.record("upload", title, itemID, "")
	if itemID != "" {
		_, err = s.state.update(itemID, "", object{"status": "salvo"})
	}
	if err == nil {
		err = s.trigger()
	}
	if err != nil {
		s.jobs.update(job, "error", "Não foi possível acionar a importação.")
		sendJSON(w, r, http.StatusServiceUnavailable, object{"error": "Não foi possível acionar a importação."})
		return
	}
	s.jobs.update(job, "done", detail)
	sendJSON(w, r, http.StatusOK, object{"ok": true})
}

func (s *transfers) enqueue(w http.ResponseWriter, r *http.Request) {
	raw, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 1<<20))
	if err != nil {
		sendJSON(w, r, http.StatusBadRequest, object{"error": "Tamanho da requisição inválido."})
		return
	}
	body, _ := decodeObject(raw)
	location := strings.TrimSpace(stringValue(body["url"]))
	folder := strings.TrimSpace(stringValue(body["folder"]))
	itemID := strings.TrimSpace(stringValue(body["itemId"]))
	albumKey := strings.TrimSpace(stringValue(body["albumKey"]))
	if albumKey != "" && itemID == "" {
		sendJSON(w, r, http.StatusBadRequest, object{"error": "albumKey exige itemId"})
		return
	}
	parsed, err := parsePublicURL(location)
	if err == nil {
		ctx, cancel := context.WithTimeout(r.Context(), 15*time.Second)
		_, err = publicIPs(ctx, parsed.Hostname())
		cancel()
	}
	if err != nil {
		sendJSON(w, r, http.StatusBadRequest, object{"error": err.Error()})
		return
	}
	title := folder
	if title == "" {
		characters := []rune(location)
		title = string(characters[:min(50, len(characters))])
	}
	job, initial := s.jobs.record("direct", title, itemID, albumKey)
	go func() {
		if err := s.download(parsed, folder, itemID, albumKey, job); err != nil {
			detail := err.Error()
			if albumKey != "" {
				if _, stateErr := s.state.update(itemID, albumKey, object{"status": "a_baixar"}); stateErr != nil {
					detail += "; não foi possível restaurar o estado do álbum"
				}
			}
			s.jobs.update(job, "error", detail)
		}
	}()
	sendJSON(w, r, http.StatusAccepted, object{"ok": true, "job": initial})
}

func (s *transfers) download(location *url.URL, folder, itemID, albumKey string, job *catalogJob) error {
	rawFilename := path.Base(strings.TrimRight(location.Path, "/"))
	if rawFilename == "." {
		rawFilename = "album.zip"
	}
	filename := safeFileStem(rawFilename, "album.bin")
	inbox, err := s.inbox()
	if err != nil {
		return err
	}
	defer inbox.inbox.Close()
	if itemID != "" {
		if _, err = s.state.update(itemID, albumKey, object{"status": "baixando"}); err != nil {
			return err
		}
	}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, location.String(), nil)
	if err != nil {
		return fmt.Errorf("URL invalida")
	}
	req.Header.Set("User-Agent", "HomelabDiscoteca/1.0")
	req.Header.Set("Accept-Encoding", "identity")
	resp, err := s.client.Do(req)
	if err != nil {
		return fmt.Errorf("Não foi possível baixar o arquivo")
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		reason := http.StatusText(resp.StatusCode)
		if _, message, found := strings.Cut(resp.Status, " "); found {
			reason = message
		}
		return fmt.Errorf("HTTP Error %d: %s", resp.StatusCode, reason)
	}

	isZIP := strings.HasSuffix(strings.ToLower(filename), ".zip")
	label := filename
	dest := filepath.Join(safeFileStem(folder, "direct"), filename)
	if isZIP {
		label = "ZIP"
		dest = ".dl_" + secureHex(3) + "_" + filename
		defer inbox.inbox.Remove(dest)
	}
	total := max(resp.ContentLength, 0)
	var lastReport time.Time
	source := &progressReader{
		Reader: &idleReader{source: resp.Body, timeout: 90 * time.Second, cancel: cancel},
		report: func(received int64) {
			now := time.Now()
			if now.Sub(lastReport) >= 500*time.Millisecond {
				lastReport = now
				detail := fmt.Sprintf("Baixando %s (%d MB)", label, received>>20)
				if total > 0 {
					detail = fmt.Sprintf("Baixando %s %d%% (%d/%d MB)", label, int(100*float64(received)/float64(total)), received>>20, total>>20)
				}
				s.jobs.progress(job, detail, received, total)
			}
		},
	}
	if err = inbox.writeFile(dest, source); err != nil {
		return err
	}
	if total == 0 {
		total = source.size
	}
	s.jobs.progress(job, "", source.size, total)

	detail := filename + " salvo → Beets + Navidrome acionados!"
	if isZIP {
		s.jobs.update(job, "", "Extraindo arquivos lossless...")
		album := safeFileStem(folder, safeFileStem(strings.TrimSuffix(dest, filepath.Ext(dest)), "album"))
		count, err := inbox.extractZIP(dest, album)
		if err != nil {
			return err
		}
		detail = fmt.Sprintf("ZIP extraido (%d arquivos) → Beets + Navidrome acionados!", count)
	}
	if err = s.trigger(); err != nil {
		return err
	}
	if itemID != "" && albumKey == "" {
		if _, err = s.state.update(itemID, "", object{"status": "salvo"}); err != nil {
			return err
		}
	}
	s.jobs.update(job, "done", detail)
	return nil
}

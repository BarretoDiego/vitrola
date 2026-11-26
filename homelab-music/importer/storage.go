package main

import (
	"archive/zip"
	"fmt"
	"io"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"strings"
)

const maxExtractBytes = 4 << 30

func (s *importer) writeFile(dest string, src io.Reader) error {
	parent := filepath.Dir(dest)
	if err := s.inbox.MkdirAll(parent, 0777); err != nil {
		return err
	}
	tmp := filepath.Join(parent, ".incoming-"+randomID()+".part")
	file, err := s.inbox.OpenFile(tmp, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0666)
	if err != nil {
		return err
	}
	defer s.inbox.Remove(tmp)
	_, copyErr := io.Copy(file, src)
	closeErr := file.Close()
	if copyErr != nil {
		return copyErr
	}
	if closeErr != nil {
		return closeErr
	}
	return s.inbox.Rename(tmp, dest)
}

func (s *importer) extractZIP(src, dest string) (int, error) {
	file, err := s.inbox.Open(src)
	if err != nil {
		return 0, err
	}
	defer file.Close()
	st, err := file.Stat()
	if err != nil {
		return 0, err
	}
	archive, err := zip.NewReader(file, st.Size())
	if err != nil {
		return 0, err
	}
	stage := ".extract-" + randomID()
	if err = s.inbox.Mkdir(stage, 0700); err != nil {
		return 0, err
	}
	defer s.inbox.RemoveAll(stage)

	var total uint64
	var members []string
	staged := make(map[string]string)
	for _, entry := range archive.File {
		if entry.FileInfo().IsDir() {
			continue
		}
		name := path.Clean(entry.Name)
		if !filepath.IsLocal(filepath.FromSlash(name)) || name == "." || !entry.Mode().IsRegular() {
			return 0, fmt.Errorf("ZIP invalido: %s", entry.Name)
		}
		if entry.UncompressedSize64 > maxExtractBytes-total {
			return 0, fmt.Errorf("ZIP excede limite de 4 GiB")
		}
		total += entry.UncompressedSize64
		name = filepath.FromSlash(name)
		data, err := entry.Open()
		if err != nil {
			return 0, err
		}
		if staged[name] == "" {
			staged[name] = filepath.Join(stage, "."+randomID()+".part")
		}
		err = s.writeFile(staged[name], data)
		_ = data.Close()
		if err != nil {
			return 0, err
		}
		members = append(members, name)
	}

	if err = s.inbox.MkdirAll(dest, 0777); err != nil {
		return 0, err
	}
	// Repeated member names contain the last entry, as in the original importer.
	published := make(map[string]bool, len(members))
	for _, name := range members {
		if published[name] {
			continue
		}
		target := filepath.Join(dest, name)
		if err = s.inbox.MkdirAll(filepath.Dir(target), 0777); err != nil {
			return 0, err
		}
		if err = s.inbox.Rename(staged[name], target); err != nil {
			return 0, err
		}
		published[name] = true
	}
	return len(members), nil
}

func (s *importer) upload(w http.ResponseWriter, r *http.Request) {
	query := r.URL.Query()
	filename := safeName(query.Get("filename"), "upload.flac")
	folder := safeName(query.Get("folder"), "")
	title := filename
	dest := filepath.Join(folder, filename)
	isZIP := strings.HasSuffix(strings.ToLower(filename), ".zip")
	if isZIP {
		dest = ".up_" + randomID()[:6] + "_" + filename
		defer s.inbox.Remove(dest)
	}

	if err := s.writeFile(dest, r.Body); err != nil {
		sendJSON(w, http.StatusInternalServerError, response{"error": err.Error()})
		return
	}
	if isZIP {
		album := safeName(strings.TrimSuffix(filename, filepath.Ext(filename)), "album")
		if folder != "" {
			album = folder
		}
		count, err := s.extractZIP(dest, album)
		if err != nil {
			sendJSON(w, http.StatusBadRequest, response{"error": err.Error()})
			return
		}
		title = fmt.Sprintf("%s (%d arquivos)", filename, count)
	}
	s.addJob("upload", title, "done")
	if err := s.trigger(); err != nil {
		sendJSON(w, http.StatusInternalServerError, response{"error": err.Error()})
		return
	}
	sendJSON(w, http.StatusOK, response{"ok": true})
}

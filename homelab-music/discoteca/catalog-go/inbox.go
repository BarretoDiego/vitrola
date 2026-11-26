package catalog

import (
	"archive/zip"
	"fmt"
	"io"
	"os"
	"path"
	"path/filepath"
)

type inboxFiles struct{ inbox *os.Root }

const maxExtractBytes = 6 << 30

func (s *inboxFiles) writeFile(dest string, src io.Reader) error {
	parent := filepath.Dir(dest)
	if err := s.inbox.MkdirAll(parent, 0777); err != nil {
		return err
	}
	tmp := filepath.Join(parent, ".incoming-"+secureHex(4)+".part")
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

func (s *inboxFiles) extractZIP(src, dest string) (int, error) {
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
	stage := ".extract-" + secureHex(4)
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
			return 0, fmt.Errorf("ZIP excede limite de 6 GiB")
		}
		total += entry.UncompressedSize64
		name = filepath.FromSlash(name)
		data, err := entry.Open()
		if err != nil {
			return 0, err
		}
		if staged[name] == "" {
			staged[name] = filepath.Join(stage, "."+secureHex(4)+".part")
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

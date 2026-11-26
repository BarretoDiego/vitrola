package main

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"path"
	"path/filepath"
	"strings"
	"time"
)

const userAgent = "HomelabMusicImporter/1.0 (+https://archive.org)"

var nonPublicRanges = []netip.Prefix{
	netip.MustParsePrefix("0.0.0.0/8"),
	netip.MustParsePrefix("100.64.0.0/10"),
	netip.MustParsePrefix("192.0.0.0/24"),
	netip.MustParsePrefix("192.0.2.0/24"),
	netip.MustParsePrefix("198.18.0.0/15"),
	netip.MustParsePrefix("198.51.100.0/24"),
	netip.MustParsePrefix("203.0.113.0/24"),
	netip.MustParsePrefix("240.0.0.0/4"),
	netip.MustParsePrefix("64:ff9b::/96"),
	netip.MustParsePrefix("64:ff9b:1::/48"),
	netip.MustParsePrefix("100::/64"),
	netip.MustParsePrefix("2001:db8::/32"),
	netip.MustParsePrefix("2002::/16"),
}

func parsePublicURL(raw string) (*url.URL, error) {
	parsed, err := url.Parse(raw)
	if err != nil || parsed.Hostname() == "" || (parsed.Scheme != "http" && parsed.Scheme != "https") {
		return nil, fmt.Errorf("URL invalida: use apenas http:// ou https://")
	}
	return parsed, nil
}

func publicIPs(ctx context.Context, host string) ([]netip.Addr, error) {
	addresses, err := net.DefaultResolver.LookupNetIP(ctx, "ip", host)
	if err != nil {
		return nil, err
	}
	for _, addr := range addresses {
		ip := addr.Unmap()
		if !ip.IsGlobalUnicast() || ip.IsPrivate() {
			return nil, fmt.Errorf("Host nao permitido (%s)", ip)
		}
		for _, prefix := range nonPublicRanges {
			if prefix.Contains(ip) {
				return nil, fmt.Errorf("Host nao permitido (%s)", ip)
			}
		}
	}
	return addresses, nil
}

func publicClient() *http.Client {
	transport := http.DefaultTransport.(*http.Transport).Clone()
	transport.Proxy = nil
	transport.ResponseHeaderTimeout = 60 * time.Second
	dialer := net.Dialer{Timeout: 30 * time.Second}
	transport.DialContext = func(ctx context.Context, network, address string) (net.Conn, error) {
		host, port, err := net.SplitHostPort(address)
		if err != nil {
			return nil, err
		}
		ips, err := publicIPs(ctx, host)
		if err != nil {
			return nil, err
		}
		for _, ip := range ips {
			conn, dialErr := dialer.DialContext(ctx, network, net.JoinHostPort(ip.String(), port))
			if dialErr == nil {
				return conn, nil
			}
			err = dialErr
		}
		if err == nil {
			err = fmt.Errorf("Host sem endereço: %s", host)
		}
		return nil, err
	}
	return &http.Client{Transport: transport}
}

func (s *importer) openRemote(ctx context.Context, location string) (*http.Response, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, location, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", userAgent)
	resp, err := s.client.Do(req)
	if err != nil {
		return nil, err
	}
	if resp.StatusCode >= 200 && resp.StatusCode < 300 {
		return resp, nil
	}
	_ = resp.Body.Close()
	return nil, fmt.Errorf("HTTP Error %s", resp.Status)
}

func (s *importer) remoteJSON(ctx context.Context, location string, timeout time.Duration, output any) error {
	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	resp, err := s.openRemote(ctx, location)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	return json.NewDecoder(io.LimitReader(resp.Body, 32<<20)).Decode(output)
}

func textValue(raw any) string {
	if raw == nil {
		return ""
	}
	return fmt.Sprint(raw)
}

func getOr(values map[string]any, key string, fallback any) any {
	if value, exists := values[key]; exists {
		return value
	}
	return fallback
}

func (s *importer) search(ctx context.Context, query string) ([]response, error) {
	items := make([]response, 0)
	query = strings.TrimSpace(query)
	if query == "" {
		return items, nil
	}
	values := url.Values{
		"q":      {fmt.Sprintf(`(%s) AND mediatype:(audio) AND format:("Flac" OR "24bit Flac")`, query)},
		"fl[]":   {"identifier", "title", "creator", "date", "downloads", "collection"},
		"sort[]": {"downloads desc"}, "rows": {"20"}, "page": {"1"}, "output": {"json"},
	}
	var result struct {
		Response struct{ Docs []map[string]any }
	}
	if err := s.remoteJSON(ctx, "https://archive.org/advancedsearch.php?"+values.Encode(), 20*time.Second, &result); err != nil {
		return nil, err
	}
	for _, doc := range result.Response.Docs {
		id := getOr(doc, "identifier", "")
		creator := doc["creator"]
		if list, ok := creator.([]any); ok {
			parts := make([]string, 0, 2)
			for _, author := range list[:min(2, len(list))] {
				parts = append(parts, textValue(author))
			}
			creator = strings.Join(parts, ", ")
		}
		author := textValue(creator)
		if author == "" {
			author = "Desconhecido"
		}
		date := []rune(textValue(doc["date"]))
		items = append(items, response{
			"identifier": id, "title": getOr(doc, "title", id), "creator": author,
			"date": string(date[:min(len(date), 10)]), "downloads": getOr(doc, "downloads", 0),
			"url": "https://archive.org/details/" + textValue(id),
		})
	}
	return items, nil
}

type progressReader struct {
	io.Reader
	report func(int64)
	size   int64
}

func (p *progressReader) Read(buf []byte) (int, error) {
	n, err := p.Reader.Read(buf)
	p.size += int64(n)
	if n > 0 {
		p.report(p.size)
	}
	return n, err
}

type idleReader struct {
	source  io.Reader
	timeout time.Duration
	cancel  context.CancelFunc
}

func (r *idleReader) Read(buffer []byte) (int, error) {
	timer := time.AfterFunc(r.timeout, r.cancel)
	defer timer.Stop()
	return r.source.Read(buffer)
}

func (s *importer) download(location, dest string, current *job, label string) error {
	// Audio downloads may be long. Apply the timeout to each stalled read,
	// matching the Python importer's socket timeout.
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	resp, err := s.openRemote(ctx, location)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	var src io.Reader = &idleReader{source: resp.Body, timeout: 60 * time.Second, cancel: cancel}
	if current != nil && resp.ContentLength > 0 {
		last := int64(-1)
		src = &progressReader{Reader: src, report: func(written int64) {
			percent := written * 100 / resp.ContentLength
			if percent != last {
				s.updateJob(current, "running", fmt.Sprintf("%s %d%% (%d/%d MB)", label, percent, written>>20, resp.ContentLength>>20))
				last = percent
			}
		}}
	}
	return s.writeFile(dest, src)
}

func quoteArchivePath(name string) string {
	pieces := strings.Split(name, "/")
	for i, piece := range pieces {
		pieces[i] = url.PathEscape(piece)
	}
	return strings.Join(pieces, "/")
}

func (s *importer) downloadAlbum(current *job, identifier, title string) error {
	type file struct{ Name, Source string }
	var meta struct{ Files []file }
	id := url.PathEscape(identifier)
	if err := s.remoteJSON(context.Background(), "https://archive.org/metadata/"+id, 25*time.Second, &meta); err != nil {
		return err
	}

	var tracks, originals []file
	var cover string
	for _, item := range meta.Files {
		lower := strings.ToLower(item.Name)
		if strings.HasSuffix(lower, ".flac") && !strings.HasPrefix(item.Name, "__") {
			tracks = append(tracks, item)
			if item.Source == "original" {
				originals = append(originals, item)
			}
		}
		switch path.Ext(lower) {
		case ".jpg", ".jpeg", ".png":
			if cover == "" && !strings.Contains(lower, "thumb") {
				cover = item.Name
			}
		}
	}
	if len(originals) > 0 {
		tracks = originals
	}
	if len(tracks) == 0 {
		return fmt.Errorf("Nenhum arquivo .flac encontrado neste item do Internet Archive")
	}
	album := safeName(title+"_"+identifier, "album")
	prefix := "https://archive.org/download/" + id + "/"
	if cover != "" {
		_ = s.download(prefix+quoteArchivePath(cover), filepath.Join(album, "cover.jpg"), nil, "")
	}
	for index, track := range tracks {
		filename := safeName(path.Base(track.Name), fmt.Sprintf("track_%02d.flac", index+1))
		label := fmt.Sprintf("Faixa %d/%d", index+1, len(tracks))
		s.updateJob(current, "running", fmt.Sprintf("Baixando faixa %d/%d: %s", index+1, len(tracks), filename))
		if err := s.download(prefix+quoteArchivePath(track.Name), filepath.Join(album, filename), current, label); err != nil {
			return err
		}
	}
	if err := s.trigger(); err != nil {
		return err
	}
	s.updateJob(current, "done", fmt.Sprintf("%d faixas FLAC baixadas e enviadas para Beets + Navidrome!", len(tracks)))
	return nil
}

func (s *importer) downloadDirect(current *job, location *url.URL, folder string) error {
	rawFilename := path.Base(strings.TrimRight(location.Path, "/"))
	if rawFilename == "." {
		rawFilename = "download.zip"
	}
	filename := safeName(rawFilename, "download.bin")
	if strings.HasSuffix(strings.ToLower(filename), ".zip") {
		tmp := ".dl_" + randomID()[:6] + "_" + filename
		defer s.inbox.Remove(tmp)
		s.updateJob(current, "running", "Baixando ZIP: "+filename)
		if err := s.download(location.String(), tmp, current, "Baixando ZIP"); err != nil {
			return err
		}
		album := safeName(folder, safeName(strings.TrimSuffix(tmp, filepath.Ext(tmp)), "album"))
		s.updateJob(current, "running", "Extraindo arquivos lossless...")
		count, err := s.extractZIP(tmp, album)
		if err != nil {
			return err
		}
		if err = s.trigger(); err != nil {
			return err
		}
		s.updateJob(current, "done", fmt.Sprintf("ZIP extraido (%d arquivos) e enviado para Beets + Navidrome!", count))
		return nil
	}
	album := safeName(folder, "direct_downloads")
	s.updateJob(current, "running", "Baixando arquivo: "+filename)
	if err := s.download(location.String(), filepath.Join(album, filename), current, filename); err != nil {
		return err
	}
	if err := s.trigger(); err != nil {
		return err
	}
	s.updateJob(current, "done", filename+" baixado e enviado para Beets + Navidrome!")
	return nil
}

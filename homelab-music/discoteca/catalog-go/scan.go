package catalog

import (
	"context"
	"io/fs"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"
)

var (
	artistDelimiter  = regexp.MustCompile(`[,&/+]`)
	transmissionName = regexp.MustCompile(`4:name(\d+):`)
)

type libraryFolder struct {
	path, normalized string
	count            int
	sizeMB           float64
	formats          []string
}

type pendingEntry struct {
	Source     string `json:"source"`
	Name       string `json:"name"`
	normalized string
}

type libraryScan struct {
	Scan  object
	Items map[string]object
	count int
	epoch time.Time
}

type scanner struct {
	catalogPath, musicDir, dataDir, inboxDir, downloadsDir, transmissionDir string
	navidrome                                                               *navidrome

	running     sync.Mutex
	mu          sync.RWMutex
	snapshot    *libraryScan
	countMu     sync.Mutex
	countUntil  time.Time
	cachedCount any
}

func newScanner(app, data, music string, nd *navidrome) *scanner {
	return &scanner{
		catalogPath: filepath.Join(app, "catalogo.json"), dataDir: data, musicDir: music,
		inboxDir: "/inbox", downloadsDir: "/downloads", transmissionDir: "/transmission-resume", navidrome: nd,
	}
}

func folderAudio(file string) bool {
	switch strings.ToLower(filepath.Ext(file)) {
	case ".flac", ".alac", ".wav", ".aiff", ".mp3", ".m4a", ".ogg", ".opus":
		return true
	default:
		return false
	}
}

func scanFolders(music string, strict bool) ([]libraryFolder, int, error) {
	folders := []libraryFolder{}
	ord := make(map[string]int)
	total := 0
	err := filepath.WalkDir(music, func(file string, entry fs.DirEntry, err error) error {
		if err != nil {
			if strict {
				return err
			}
			return nil
		}
		if entry.IsDir() {
			if filepath.Dir(file) == music && (strings.EqualFold(entry.Name(), "podcasts") || strings.EqualFold(entry.Name(), "playlists")) {
				return filepath.SkipDir
			}
			return nil
		}
		if !folderAudio(entry.Name()) {
			return nil
		}
		if entry.Type()&os.ModeSymlink != 0 {
			if info, err := os.Stat(file); err == nil && info.IsDir() {
				return nil
			}
		}
		total++
		if strict {
			return nil
		}
		dir := filepath.Dir(file)
		rel, err := filepath.Rel(music, dir)
		if err != nil {
			return nil
		}
		i, ok := ord[rel]
		if !ok {
			i = len(folders)
			ord[rel] = i
			folders = append(folders, libraryFolder{path: rel, normalized: normalizedText(rel)})
		}
		folder := &folders[i]
		folder.count++
		if info, err := os.Stat(file); err == nil {
			folder.sizeMB += float64(info.Size()) / (1 << 20)
		}
		ext := strings.ToUpper(strings.TrimPrefix(filepath.Ext(entry.Name()), "."))
		if !slices.Contains(folder.formats, ext) {
			folder.formats = append(folder.formats, ext)
		}
		return nil
	})
	for i := range folders {
		slices.Sort(folders[i].formats)
		folders[i].sizeMB = float64(roundedEven(folders[i].sizeMB*10)) / 10
	}
	return folders, total, err
}

type diskUsage struct{ total, free, used uint64 }

func diskAt(path string) (diskUsage, error) {
	var stats syscall.Statfs_t
	if err := syscall.Statfs(path, &stats); err != nil {
		return diskUsage{}, err
	}
	block := uint64(stats.Bsize)
	return diskUsage{
		total: uint64(stats.Blocks) * block, free: uint64(stats.Bavail) * block,
		used: uint64(stats.Blocks-stats.Bfree) * block,
	}, nil
}

func (s *scanner) pending() []pendingEntry {
	items := []pendingEntry{}
	seen := make(map[string]bool)
	add := func(source, name string) {
		normal := normalizedText(name)
		key := source + "|" + normal
		if normal != "" && !seen[key] {
			seen[key] = true
			items = append(items, pendingEntry{Source: source, Name: name, normalized: normal})
		}
	}
	entries, _ := filepath.Glob(filepath.Join(s.transmissionDir, "*.resume"))
	for _, entry := range entries {
		raw, err := os.ReadFile(entry)
		if err != nil {
			continue
		}
		m := transmissionName.FindSubmatchIndex(raw)
		if len(m) != 4 {
			continue
		}
		n, err := strconv.Atoi(string(raw[m[2]:m[3]]))
		if err != nil || n < 0 || n > len(raw)-m[1] {
			continue
		}
		add("transmission", strings.ToValidUTF8(string(raw[m[1]:m[1]+n]), "�"))
	}
	for _, entry := range []struct{ path, source string }{{s.downloadsDir, "downloads"}, {filepath.Join(s.downloadsDir, "incomplete"), "transmission"}, {s.inboxDir, "inbox"}} {
		children, _ := os.ReadDir(entry.path)
		for _, child := range children {
			name := child.Name()
			if strings.HasPrefix(name, ".") || name == "complete" || name == "incomplete" {
				continue
			}
			add(entry.source, name)
		}
	}
	return items
}

func (s *scanner) albums(ctx context.Context) []object {
	const gallery = "/app/#/album/"
	list := make([]object, 0)
	var body struct {
		Response struct {
			Albums struct{ Album []object } `json:"albumList2"`
		} `json:"subsonic-response"`
	}
	if err := s.navidrome.query(ctx, "getAlbumList2", url.Values{"type": {"alphabeticalByArtist"}, "size": {"500"}}, &body); err != nil {
		return list
	}
	for _, entry := range body.Response.Albums.Album {
		if normalizedText(stringValue(entry["genre"])) == "podcast" {
			continue
		}
		name := fallback(entry["name"], "")
		artist := fallback(entry["artist"], "")
		list = append(list, object{
			"id": entry["id"], "name": name, "artist": artist, "year": entry["year"],
			"songCount": fallback(entry["songCount"], 0), "normArtist": normalizedText(stringValue(artist)),
			"normName": normalizedText(stringValue(name)),
			"url":      strings.TrimRight(s.navidrome.public, "/") + gallery + pythonText(entry["id"]) + "/show",
		})
	}
	return list
}

func artistKeys(item object) []string {
	raw := stringValue(item["artist"])
	var keys []string
	for _, part := range artistDelimiter.Split(raw, -1) {
		if key := normalizedText(part); len(key) >= 3 {
			keys = append(keys, key)
		}
	}
	if len(keys) == 0 {
		keys = append(keys, normalizedText(raw))
	}
	return keys
}

func matchLibraryItem(item object, folders []libraryFolder, albums []object, pending []pendingEntry) object {
	keys := artistKeys(item)
	containsArtist := func(text string) bool {
		return slices.ContainsFunc(keys, func(key string) bool { return strings.Contains(text, key) })
	}
	matchedFolders := []libraryFolder{}
	matchedAlbums := []object{}
	matchedPending := []pendingEntry{}
	for _, folder := range folders {
		if containsArtist(folder.normalized) {
			matchedFolders = append(matchedFolders, folder)
		}
	}
	for _, album := range albums {
		if containsArtist(stringValue(album["normArtist"])) {
			matchedAlbums = append(matchedAlbums, album)
		}
	}
	for _, entry := range pending {
		if containsArtist(entry.normalized) {
			matchedPending = append(matchedPending, entry)
		}
	}
	if len(matchedFolders)+len(matchedAlbums)+len(matchedPending) == 0 {
		return nil
	}

	dirs := []string{}
	formats := []string{}
	var totalMB float64
	var tracks int
	for _, folder := range matchedFolders {
		if len(dirs) < 40 {
			dirs = append(dirs, folder.path)
		}
		totalMB += folder.sizeMB
		tracks += folder.count
		for _, format := range folder.formats {
			if !slices.Contains(formats, format) {
				formats = append(formats, format)
			}
		}
	}
	if tracks == 0 {
		for _, album := range matchedAlbums {
			tracks += int(positiveNumber(album["songCount"]))
		}
	}
	slices.Sort(formats)
	if len(formats) == 0 && len(matchedAlbums) > 0 {
		formats = append(formats, "NAVIDROME")
	}
	count := len(matchedAlbums)
	if count == 0 {
		count = len(matchedFolders)
	}
	return object{
		"present": len(matchedAlbums)+len(matchedFolders) > 0, "folderCount": len(matchedFolders),
		"albumCount": count, "trackCount": tracks, "sizeMb": float64(roundedEven(totalMB*10)) / 10,
		"formats": formats, "folders": dirs, "navidromeAlbums": matchedAlbums[:min(40, len(matchedAlbums))],
		"serverPending": matchedPending[:min(20, len(matchedPending))],
		"albums":        matchItemAlbums(item, matchedAlbums, matchedFolders, matchedPending),
	}
}

func (s *scanner) run(ctx context.Context) *libraryScan {
	s.running.Lock()
	defer s.running.Unlock()
	return s.scan(ctx)
}

func (s *scanner) first(ctx context.Context) *libraryScan {
	s.running.Lock()
	defer s.running.Unlock()
	if last := s.latest(); last != nil {
		return last
	}
	return s.scan(ctx)
}

func (s *scanner) scan(ctx context.Context) *libraryScan {
	doc, _ := readJSON[catalogFile](s.catalogPath)
	diskPath := s.musicDir
	if _, err := os.Stat(diskPath); os.IsNotExist(err) {
		diskPath = s.dataDir
	}
	disk, _ := diskAt(diskPath)
	folders, count, _ := scanFolders(s.musicDir, false)
	albums := s.albums(ctx)
	pending := s.pending()
	items := make(map[string]object)
	for _, item := range doc.Items {
		if state := matchLibraryItem(item, folders, albums, pending); state != nil {
			items[stringValue(item["id"])] = state
		}
	}
	now := time.Now()
	epoch := float64(now.UnixNano()) / 1e9
	result := &libraryScan{
		Scan: object{
			"scannedAt": now.Format("2006-01-02 15:04:05"), "scannedEpoch": epoch,
			"diskFreeGb":      float64(roundedEven(float64(disk.free)*10/(1<<30))) / 10,
			"diskTotalGb":     float64(roundedEven(float64(disk.total)*10/(1<<30))) / 10,
			"navidromeAlbums": len(albums), "localAudioFiles": count, "serverPending": len(pending),
		},
		epoch: now, Items: items, count: count,
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.snapshot = result
	return result
}

func (s *scanner) latest() *libraryScan {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.snapshot
}

func (s *scanner) storage() object {
	disk, err := diskAt(s.musicDir)
	if err != nil {
		return object{"trackCount": nil, "totalBytes": nil, "freeBytes": nil, "usedBytes": nil}
	}
	var total any
	if last := s.latest(); last != nil {
		total = last.count
	} else {
		s.countMu.Lock()
		defer s.countMu.Unlock()
		if !time.Now().Before(s.countUntil) {
			s.cachedCount = nil
			_, count, err := scanFolders(s.musicDir, true)
			if err == nil {
				s.cachedCount = count
			}
			s.countUntil = time.Now().Add(20 * time.Second)
		}
		total = s.cachedCount
	}
	return object{"trackCount": total, "totalBytes": disk.total, "freeBytes": disk.free, "usedBytes": disk.used}
}

package catalog

import (
	"cmp"
	"context"
	"crypto/sha1"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"golang.org/x/text/unicode/norm"
)

const libraryTrackPrefix = "library:"
const curatedTrackPrefix = "catalog:"

var (
	nonWords               = regexp.MustCompile(`[^a-z0-9]+`)
	albumParentheses       = regexp.MustCompile(`\s*\([^)]*\)`)
	albumEdition           = regexp.MustCompile(`(?i)\([^)]*edition\)`)
	albumTrailingYear      = regexp.MustCompile(`\s*\((?:19|20)\d{2}\)$`)
	navidromeSongID        = regexp.MustCompile(`^[a-zA-Z0-9_-]{1,128}$`)
	curatedTrackID         = regexp.MustCompile(`^catalog:[a-z0-9-]+:[a-f0-9]{16}:[a-f0-9]{24}$`)
	errInvalidTrackFilters = errors.New("Filtros inválidos")
	errUnavailableTrack    = errors.New("Faixa indisponível.")
	errInvalidTrack        = errors.New("Faixa inválida.")
)

func normalizedText(value string) string {
	ascii := strings.Map(func(ch rune) rune {
		if ch > 127 {
			return -1
		}
		return ch
	}, norm.NFKD.String(value))
	return strings.TrimSpace(nonWords.ReplaceAllString(strings.ToLower(ascii), " "))
}

func pythonText(value any) string {
	switch value := value.(type) {
	case nil:
		return "None"
	case bool:
		if value {
			return "True"
		}
		return "False"
	default:
		return fmt.Sprint(value)
	}
}

func stringValue(value any) string {
	if !truthy(value) {
		return ""
	}
	return pythonText(value)
}

func fallback(value, otherwise any) any {
	if truthy(value) {
		return value
	}
	return otherwise
}

func copyObject(value object) object {
	out := make(object, len(value))
	for k, v := range value {
		out[k] = v
	}
	return out
}

func mediaSize(size, duration, bitRate any) (any, bool) {
	if bytes := positiveNumber(size); bytes > 0 {
		if number, ok := size.(json.Number); ok {
			if n, err := number.Int64(); err == nil {
				return n, false
			}
		}
		return int64(bytes), false
	}
	seconds, bits := positiveNumber(duration), positiveNumber(bitRate)
	if seconds > 0 && bits > 0 {
		return roundedEven(seconds * bits * 125), true
	}
	return nil, false
}

func albumCacheKey(artist, raw string) string {
	clean := strings.TrimSpace(albumParentheses.ReplaceAllString(raw, ""))
	artistNorm := normalizedText(artist)
	if (artistNorm == "linkin park" || artistNorm == "slipknot") && albumEdition.MatchString(raw) {
		clean = strings.TrimSpace(albumTrailingYear.ReplaceAllString(raw, ""))
	}
	hash := sha1.Sum([]byte(artistNorm + "|" + normalizedText(clean)))
	return fmt.Sprintf("%x", hash[:8])
}

type release struct {
	key   string
	raw   string
	item  object
	album object
}

type catalogFile struct {
	Items []object `json:"items"`
}

func loadCuratedReleases(catalogPath, tracklistsPath string) ([]release, error) {
	document, err := readJSON[catalogFile](catalogPath)
	if err != nil {
		return nil, nil
	}
	indexed, _ := readJSON[map[string]object](tracklistsPath)
	var releases []release
	known := make(map[string]int)
	for _, item := range document.Items {
		highlights, _ := item["highlights"].([]any)
		if len(highlights) == 0 {
			highlights = []any{item["title"]}
		}
		for _, raw := range highlights {
			title, _ := raw.(string)
			key := stringValue(item["id"]) + ":" + albumCacheKey(stringValue(item["artist"]), title)
			entry := release{key: key, raw: title, item: item}
			if album := indexed[key]; album["raw"] == raw {
				entry.album = album
			}
			if index, exists := known[key]; exists {
				releases[index] = entry
				continue
			}
			known[key] = len(releases)
			releases = append(releases, entry)
		}
	}
	return releases, nil
}

func (r release) tracks() []object {
	values, _ := r.album["tracks"].([]any)
	tracks := make([]object, 0, len(values))
	cover := "artist=" + url.QueryEscape(stringValue(r.item["artist"])) + "&album=" + url.QueryEscape(r.raw) + "&v=2"
	for i, item := range values {
		track, _ := item.(map[string]any)
		info := copyObject(track)
		identity := fmt.Sprintf("%v:%v:%s", fallback(track["disc"], 1), fallback(track["number"], i+1), normalizedText(stringValue(track["title"])))
		hash := sha256.Sum256([]byte(r.key + ":" + identity))
		info["id"] = fmt.Sprintf("catalog:%s:%x", r.key, hash[:12])
		info["artist"] = fallback(track["artist"], r.album["artist"])
		info["album"], info["albumArtist"], info["year"] = r.album["title"], r.album["artist"], r.album["year"]
		info["genre"], info["label"], info["editionDate"] = r.album["genre"], r.album["label"], r.album["editionDate"]
		info["source"], info["url"], info["coverUrl"] = r.album["source"], r.album["url"], "/api/album-cover?"+cover
		info["sizeBytes"], info["sizeEstimated"] = mediaSize(nil, track["duration"], json.Number("900"))
		tracks = append(tracks, info)
	}
	return tracks
}

type tracksStore struct {
	catalogPath, tracklistsPath string
	navidrome                   *navidrome
	mu                          sync.Mutex
	pages                       map[string]trackPage
}

type trackPage struct {
	versions [2]time.Time
	body     object
}

func newTracksStore(app, data string, nd *navidrome) *tracksStore {
	return &tracksStore{
		catalogPath:    filepath.Join(app, "catalogo.json"),
		tracklistsPath: filepath.Join(data, "tracklists.json"),
		navidrome:      nd,
		pages:          make(map[string]trackPage),
	}
}

func (s *tracksStore) resolve(ctx context.Context, id string) (object, error) {
	var tracks []object
	switch {
	case strings.HasPrefix(id, libraryTrackPrefix):
		var err error
		tracks, err = s.navidrome.tracks(ctx)
		if err != nil {
			return nil, err
		}
	case curatedTrackID.MatchString(id):
		itemAndAlbum := id[len(curatedTrackPrefix):strings.LastIndexByte(id, ':')]
		releases, err := loadCuratedReleases(s.catalogPath, s.tracklistsPath)
		if err != nil {
			return nil, err
		}
		for _, r := range releases {
			if r.key == itemAndAlbum && r.album != nil {
				tracks = r.tracks()
				break
			}
		}
	default:
		return nil, errInvalidTrack
	}
	for _, item := range tracks {
		if item["id"] == id {
			return item, nil
		}
	}
	return nil, errUnavailableTrack
}

var searchTrackFields = []string{"title", "artist", "album", "albumArtist", "year", "genre", "composer"}
var sortTrackFields = map[string][]string{
	"artist": {"artist", "album", "disc", "number", "title"},
	"title":  {"title", "artist", "album", "disc", "number"},
	"album":  {"album", "albumArtist", "disc", "number", "title"},
	"year":   {"year", "artist", "album", "disc", "number"},
}

func includesTrack(track object, terms []string) bool {
	var value strings.Builder
	for _, field := range searchTrackFields {
		if text := stringValue(track[field]); text != "" {
			value.WriteString(text + " ")
		}
	}
	haystack := normalizedText(value.String())
	return !slices.ContainsFunc(terms, func(term string) bool { return !strings.Contains(haystack, term) })
}

func sortTracks(tracks []object, fields []string) {
	type indexed struct {
		track  object
		text   [5]string
		number [5]float64
	}
	ordered := make([]indexed, 0, len(tracks))
	for _, track := range tracks {
		item := indexed{track: track}
		for i, field := range fields {
			if field == "disc" || field == "number" {
				item.number[i] = positiveNumber(track[field])
			} else {
				item.text[i] = normalizedText(stringValue(track[field]))
			}
		}
		ordered = append(ordered, item)
	}
	slices.SortStableFunc(ordered, func(left, right indexed) int {
		for i, field := range fields {
			order := 0
			if field == "disc" || field == "number" {
				order = cmp.Compare(left.number[i], right.number[i])
			} else {
				order = cmp.Compare(left.text[i], right.text[i])
			}
			if order != 0 {
				return order
			}
		}
		return 0
	})
	for i, item := range ordered {
		tracks[i] = item.track
	}
}

func queryText(query url.Values, key, otherwise string) string {
	for _, value := range query[key] {
		if value != "" {
			return value
		}
	}
	return otherwise
}

func (s *tracksStore) page(ctx context.Context, query url.Values) (object, error) {
	source := queryText(query, "source", "catalog")
	number, err := strconv.Atoi(strings.TrimSpace(queryText(query, "page", "1")))
	size, errSize := strconv.Atoi(strings.TrimSpace(queryText(query, "pageSize", "40")))
	if err != nil || errSize != nil {
		return nil, errInvalidTrackFilters
	}
	size = min(200, max(1, size))
	var coverage, releaseTitle any
	tracks := make([]object, 0)
	var versions [2]time.Time
	var library []object
	switch source {
	case "catalog":
		versions = [2]time.Time{fileStamp(s.catalogPath), fileStamp(s.tracklistsPath)}
	case "library":
		library, versions[0], err = s.navidrome.snapshotTracks(ctx)
		if err != nil {
			return nil, err
		}
	default:
		return nil, errInvalidTrackFilters
	}
	key := query.Encode()
	s.mu.Lock()
	cached, found := s.pages[key]
	s.mu.Unlock()
	if found && cached.versions == versions {
		return cached.body, nil
	}
	switch source {
	case "catalog":
		releases, err := loadCuratedReleases(s.catalogPath, s.tracklistsPath)
		if err != nil {
			return nil, err
		}
		resolved := 0
		item, album := queryText(query, "item", ""), queryText(query, "album", "")
		for _, r := range releases {
			if r.album == nil {
				continue
			}
			resolved++
			if item != "" && album != "" {
				if r.item["id"] != item || r.raw != album {
					continue
				}
				releaseTitle = r.album["title"]
			}
			tracks = append(tracks, r.tracks()...)
		}
		coverage = object{"resolved": resolved, "total": len(releases)}
	case "library":
		tracks = append(tracks, library...)
	}
	search := []rune(queryText(query, "q", ""))
	terms := strings.Fields(normalizedText(string(search[:min(250, len(search))])))
	if len(terms) > 0 {
		tracks = slices.DeleteFunc(tracks, func(track object) bool { return !includesTrack(track, terms) })
	}
	fields := sortTrackFields[queryText(query, "sort", "artist")]
	if fields == nil {
		fields = sortTrackFields["artist"]
	}
	sortTracks(tracks, fields)
	total := len(tracks)
	number = min(max(1, number), max(1, (total+size-1)/size))
	start := (number - 1) * size
	body := object{
		"tracks": slices.Clone(tracks[start:min(start+size, total)]), "total": total,
		"page": number, "pageSize": size, "coverage": coverage, "release": releaseTitle,
	}
	s.mu.Lock()
	if len(s.pages) >= 96 {
		clear(s.pages)
	}
	s.pages[key] = trackPage{versions: versions, body: body}
	s.mu.Unlock()
	return body, nil
}

type navidrome struct {
	base, public, user, pass string
	client                   *http.Client

	mu         sync.Mutex
	updated    time.Time
	snapshot   []object
	refreshing bool
}

var errNavidrome = errors.New("Navidrome indisponível")

func (n *navidrome) tracks(ctx context.Context) ([]object, error) {
	tracks, _, err := n.snapshotTracks(ctx)
	return tracks, err
}

func (n *navidrome) snapshotTracks(ctx context.Context) ([]object, time.Time, error) {
	if n == nil {
		return nil, time.Time{}, errNavidrome
	}
	n.mu.Lock()
	defer n.mu.Unlock()
	if !n.updated.IsZero() {
		if time.Since(n.updated) >= 120*time.Second && !n.refreshing {
			n.refreshing = true
			go n.refresh()
		}
		return n.snapshot, n.updated, nil
	}
	tracks, err := n.loadTracks(ctx)
	if err == nil {
		n.snapshot, n.updated = tracks, time.Now()
	}
	return tracks, n.updated, err
}

func (n *navidrome) refresh() {
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Minute)
	defer cancel()
	tracks, err := n.loadTracks(ctx)
	n.mu.Lock()
	defer n.mu.Unlock()
	n.refreshing = false
	if err == nil {
		n.snapshot, n.updated = tracks, time.Now()
	}
}

func (n *navidrome) query(ctx context.Context, endpoint string, query url.Values, response any) error {
	if n == nil || n.pass == "" {
		return errNavidrome
	}
	ctx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	query.Set("u", n.user)
	query.Set("p", fmt.Sprintf("enc:%x", n.pass))
	query.Set("v", "1.16.1")
	query.Set("c", "HomelabDiscoteca")
	query.Set("f", "json")
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, strings.TrimRight(n.base, "/")+"/rest/"+endpoint+".view?"+query.Encode(), nil)
	if err != nil {
		return errNavidrome
	}
	req.Header.Set("User-Agent", "HomelabDiscoteca/1.0")
	resp, err := n.client.Do(req)
	if err != nil {
		return errNavidrome
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return errNavidrome
	}
	decoder := json.NewDecoder(resp.Body)
	decoder.UseNumber()
	if err := decoder.Decode(response); err != nil {
		return errNavidrome
	}
	return nil
}

func trackFromNavidrome(song object, publicURL string) (object, bool) {
	genres := []string{stringValue(song["genre"])}
	songGenres, _ := song["genres"].([]any)
	for _, value := range songGenres {
		genre, _ := value.(map[string]any)
		genres = append(genres, stringValue(genre["name"]))
	}
	folders := strings.Split(path.Dir(stringValue(song["path"])), "/")
	isPodcast := slices.ContainsFunc(genres, func(name string) bool { return normalizedText(name) == "podcast" }) ||
		slices.ContainsFunc(folders, func(name string) bool { return strings.EqualFold(name, "podcasts") })
	id, validID := song["id"].(string)
	if !validID || id == "" || truthy(song["isVideo"]) || song["type"] == "podcast" || song["mediaType"] == "podcast" || isPodcast {
		return nil, false
	}
	var unique []string
	for _, genre := range genres {
		if genre != "" && !slices.Contains(unique, genre) {
			unique = append(unique, genre)
		}
	}
	publicURL = strings.TrimRight(publicURL, "/")
	browserURL := publicURL
	if albumID := stringValue(song["albumId"]); albumID != "" {
		browserURL += "/app/#/album/" + encodeFilename(albumID) + "/show"
	}
	var audioURL any
	if navidromeSongID.MatchString(id) {
		audioURL = "/api/music/audio/" + id
	}
	size, estimate := mediaSize(song["size"], song["duration"], song["bitRate"])
	explicit := map[string]any{"explicit": true, "clean": false}[stringValue(song["explicitStatus"])]
	return object{
		"id": libraryTrackPrefix + id, "title": song["title"], "artist": fallback(song["displayArtist"], song["artist"]),
		"album": song["album"], "albumArtist": fallback(song["displayAlbumArtist"], song["albumArtist"]),
		"year": song["year"], "genre": strings.Join(unique, ", "), "duration": song["duration"],
		"number": song["track"], "disc": song["discNumber"], "composer": song["displayComposer"],
		"bpm": fallback(song["bpm"], nil), "isrc": song["isrc"], "explicit": explicit,
		"format": song["suffix"], "bitRate": song["bitRate"], "bitDepth": song["bitDepth"],
		"sampleRate": song["samplingRate"], "channels": song["channelCount"], "addedAt": song["created"],
		"sizeBytes": size, "sizeEstimated": estimate, "audioUrl": audioURL, "source": "Navidrome", "url": browserURL,
	}, true
}

func (n *navidrome) loadTracks(ctx context.Context) ([]object, error) {
	const batch = 500
	var tracks []object
	var previousPage []string
	found := make(map[string]int)
	for offset := 0; ; {
		parameters := url.Values{
			"query": {""}, "artistCount": {"0"}, "albumCount": {"0"},
			"songCount": {strconv.Itoa(batch)}, "songOffset": {strconv.Itoa(offset)},
		}
		var result struct {
			Response struct {
				Status string
				Search struct{ Song []object } `json:"searchResult3"`
			} `json:"subsonic-response"`
		}
		err := n.query(ctx, "search3", parameters, &result)
		if err != nil || result.Response.Status != "ok" {
			return nil, errNavidrome
		}
		page := result.Response.Search.Song
		ids := make([]string, 0, len(page))
		for _, song := range page {
			ids = append(ids, stringValue(song["id"]))
			if track, visible := trackFromNavidrome(song, n.public); visible {
				id := stringValue(track["id"])
				if position, exists := found[id]; exists {
					tracks[position] = track
					continue
				}
				found[id] = len(tracks)
				tracks = append(tracks, track)
			}
		}
		if previousPage != nil && slices.Equal(ids, previousPage) {
			return nil, errNavidrome
		}
		previousPage = ids
		if len(page) < batch {
			break
		}
		offset += len(page)
	}
	return tracks, nil
}

func roundedEven(n float64) int64 {
	if n < 0 || n >= float64((1<<63)-1) {
		return 0
	}
	i := int64(n)
	fraction := n - float64(i)
	if fraction > 0.5 || (fraction == 0.5 && i%2 == 1) {
		return i + 1
	}
	return i
}

func fileStamp(name string) time.Time {
	if info, err := os.Stat(name); err == nil {
		return info.ModTime()
	}
	return time.Time{}
}

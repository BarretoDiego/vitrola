package catalog

import (
	"bytes"
	"context"
	_ "embed"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"sync"
	"time"
)

//go:embed cover_rules.json
var coverRulesData []byte

type coverRules struct {
	Aliases     map[string][]string
	Overrides   []struct{ Match, Artist, Title string }
	Verified    []coverCandidate
	BadKeywords []string
}

var verifiedCoverRules = func() coverRules {
	var rules coverRules
	if err := json.Unmarshal(coverRulesData, &rules); err != nil {
		panic(err)
	}
	return rules
}()

var coverSuffix = regexp.MustCompile(`^(.*?)\s*\(([^()]+)\)\s*$`)
var coverYear = regexp.MustCompile(`,?\s*(?:19|20)\d\d`)
var coverBracket = regexp.MustCompile(`\s*[(\[].*?[)\]]`)
var coverFilename = regexp.MustCompile(`^[a-zA-Z0-9_.-]+$`)

type coverCandidate struct {
	Artist, Title, Source, Cover string
	Score                        float64
}

type coverService struct {
	server  *server
	client  *http.Client
	locks   sync.Map
	auditMu sync.Mutex
	slots   chan struct{}
}

func coverHighlight(artist, title string) (string, string) {
	title = strings.TrimSpace(title)
	if parts := coverSuffix.FindStringSubmatch(title); len(parts) == 3 {
		title = strings.TrimSpace(parts[1])
		label := strings.Trim(coverYear.ReplaceAllString(parts[2], ""), " ,-")
		skip := false
		for _, part := range []string{"com ", "ao vivo", "reedi", "póstumo", "postumo", "dir.", "deluxe", "vol"} {
			skip = skip || strings.HasPrefix(strings.ToLower(label), part)
		}
		if label != "" && !skip {
			artist = label
		}
	}
	key := normalizedText(title)
	for _, rule := range verifiedCoverRules.Overrides {
		if key == rule.Match || (len(rule.Match) > 2 && strings.HasPrefix(key, rule.Match)) {
			return rule.Artist, rule.Title
		}
	}
	return artist, title
}

func wordSet(text string) map[string]bool {
	words := map[string]bool{}
	for _, word := range strings.Fields(text) {
		words[word] = true
	}
	return words
}

func coverArtists(expected, candidate string) float64 {
	left, right := normalizedText(expected), normalizedText(candidate)
	if left == "" || right == "" {
		return 0
	}
	if left == right || strings.ReplaceAll(left, " ", "") == strings.ReplaceAll(right, " ", "") {
		return 1
	}
	var variants []string
	for _, part := range artistDelimiter.Split(expected, -1) {
		if norm := normalizedText(part); norm != "" {
			variants = append(variants, norm)
		}
	}
	variants = append(variants, left)
	var aliasList []string
	for _, variant := range variants {
		aliasList = append(aliasList, verifiedCoverRules.Aliases[variant]...)
	}
	variants = append(variants, aliasList...)
	var best float64
	rightTerms := wordSet(right)
	for _, variant := range variants {
		switch {
		case len(variant) < 2:
			continue
		case variant == right:
			return 1
		case len(variant) >= 4 && (strings.Contains(variant, right) || strings.Contains(right, variant)):
			best = max(best, 0.9)
		default:
			leftTerms := wordSet(variant)
			overlap, long := 0, false
			for term := range leftTerms {
				if rightTerms[term] {
					overlap++
					long = long || len(term) >= 4
				}
			}
			ratio := float64(overlap) / float64(min(len(leftTerms), len(rightTerms)))
			if ratio >= 0.65 && (overlap >= 2 || long) {
				best = max(best, 0.8*ratio)
			}
		}
	}
	return best
}

func coverTitles(expected, candidate string) float64 {
	left := normalizedText(coverBracket.ReplaceAllString(expected, ""))
	right := normalizedText(coverBracket.ReplaceAllString(candidate, ""))
	if left == "" || right == "" {
		return 0
	}
	if left == right || strings.ReplaceAll(left, " ", "") == strings.ReplaceAll(right, " ", "") {
		return 1
	}
	first, _, _ := strings.Cut(right, " ")
	if len(left) >= 2 && (left == first || (len(left) >= 3 && (strings.Contains(left, right) || strings.Contains(right, left)))) {
		return 0.88
	}
	leftWords, rightWords := wordSet(left), wordSet(right)
	overlap, denominator := 0, 0
	for word := range leftWords {
		if len(word) > 1 {
			denominator++
			if rightWords[word] {
				overlap++
			}
		}
	}
	return float64(overlap) / float64(max(denominator, 1))
}

func (c *coverService) query(ctx context.Context, base string, args url.Values, output any) bool {
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	return fetchJSON(ctx, c.client, base+"?"+args.Encode(), output) == nil
}

func (c *coverService) deezer(ctx context.Context, artist, album string) []coverCandidate {
	for _, term := range []string{artist + " " + album, fmt.Sprintf("artist:%q album:%q", artist, album)} {
		var data struct{ Data []object }
		if !c.query(ctx, "https://api.deezer.com/search/album", url.Values{"q": {term}, "limit": {"12"}}, &data) {
			continue
		}
		var matches []coverCandidate
		for _, item := range data.Data {
			cover := stringValue(fallback(item["cover_xl"], item["cover_big"]))
			if cover == "" || strings.Contains(cover, "default") {
				continue
			}
			matches = append(matches, coverCandidate{
				Source: "deezer", Cover: cover, Title: stringValue(item["title"]), Artist: stringValue(stateChild(item, "artist")["name"]),
			})
		}
		if len(matches) > 0 {
			return matches
		}
	}
	return nil
}

func (c *coverService) itunes(ctx context.Context, artist, album string) []coverCandidate {
	for _, region := range []string{"BR", "US"} {
		var data struct{ Results []object }
		q := url.Values{"term": {artist + " " + album}, "entity": {"album"}, "country": {region}, "limit": {"12"}}
		if !c.query(ctx, "https://itunes.apple.com/search", q, &data) {
			continue
		}
		var matches []coverCandidate
		for _, item := range data.Results {
			cover := strings.ReplaceAll(stringValue(item["artworkUrl100"]), "100x100bb", "600x600bb")
			if cover != "" {
				matches = append(matches, coverCandidate{
					Source: "itunes-" + strings.ToLower(region), Cover: cover, Artist: stringValue(item["artistName"]), Title: stringValue(item["collectionName"]),
				})
			}
		}
		if len(matches) > 0 {
			return matches
		}
	}
	return nil
}

func (c *coverService) musicbrainz(ctx context.Context, artist, album string) []coverCandidate {
	var release struct {
		Groups []object `json:"release-groups"`
	}
	q := url.Values{"query": {fmt.Sprintf("releasegroup:%q AND artist:%q", album, artist)}, "fmt": {"json"}, "limit": {"5"}}
	if !c.query(ctx, "https://musicbrainz.org/ws/2/release-group/", q, &release) {
		return nil
	}
	var matches []coverCandidate
	for _, row := range release.Groups {
		id := stringValue(row["id"])
		if id == "" {
			continue
		}
		var names []string
		for _, credit := range asObjects(row["artist-credit"]) {
			names = append(names, stringValue(credit["name"]))
		}
		matches = append(matches, coverCandidate{
			Source: "musicbrainz-caa", Artist: strings.Join(names, " "), Title: stringValue(row["title"]),
			Cover: "https://coverartarchive.org/release-group/" + url.PathEscape(id) + "/front-500",
		})
	}
	return matches
}

func coverScore(value float64) float64 {
	return float64(roundedEven(value*100)) / 100
}

func (c *coverService) pick(ctx context.Context, artist, album string, allowArtistOnly bool) coverCandidate {
	nArtist, nAlbum := normalizedText(artist), normalizedText(album)
	for _, candidate := range verifiedCoverRules.Verified {
		if candidate.Artist == nArtist && candidate.Title == nAlbum {
			candidate.Artist, candidate.Title, candidate.Score = artist, album, 1
			return candidate
		}
	}
	primary := strings.TrimSpace(artistDelimiter.Split(artist, 2)[0])
	candidates := append(c.deezer(ctx, primary, album), c.itunes(ctx, primary, album)...)
	best := coverCandidate{}
	bestScore := 0.0
	for _, candidate := range candidates {
		text := strings.ToLower(candidate.Artist + " " + candidate.Title)
		if slices.ContainsFunc(verifiedCoverRules.BadKeywords, func(word string) bool { return strings.Contains(text, word) }) {
			continue
		}
		aScore, tScore := coverArtists(artist, candidate.Artist), coverTitles(album, candidate.Title)
		if aScore < 0.55 || (tScore < 0.35 && !allowArtistOnly) {
			continue
		}
		score := aScore*0.45 + tScore*0.55
		if score > bestScore {
			candidate.Score = coverScore(score)
			bestScore = score
			best = candidate
		}
	}
	if best.Score >= 0.58 {
		return best
	}
	for _, candidate := range c.musicbrainz(ctx, primary, album) {
		aScore, tScore := coverArtists(artist, candidate.Artist), coverTitles(album, candidate.Title)
		if aScore >= 0.55 && tScore >= 0.45 {
			candidate.Score = coverScore(aScore*0.45 + tScore*0.55)
			return candidate
		}
	}
	if allowArtistOnly {
		return best
	}
	return coverCandidate{}
}

func (c *coverService) download(ctx context.Context, address, dest string) bool {
	ctx, cancel := context.WithTimeout(ctx, 14*time.Second)
	defer cancel()
	if _, err := parsePublicURL(address); err != nil {
		return false
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, address, nil)
	if err != nil {
		return false
	}
	req.Header.Set("User-Agent", "HomelabDiscotecaAudit/1.0")
	resp, err := c.client.Do(req)
	if err != nil {
		return false
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return false
	}
	const limit = 16 << 20
	raw, err := io.ReadAll(io.LimitReader(resp.Body, limit+1))
	if err != nil || len(raw) < 1500 || len(raw) > limit {
		return false
	}
	root, err := os.OpenRoot(filepath.Dir(dest))
	if err != nil {
		return false
	}
	defer root.Close()
	return (&inboxFiles{root}).writeFile(filepath.Base(dest), bytes.NewReader(raw)) == nil
}

func (c *coverService) acquire(ctx context.Context, name string) (func(), bool) {
	lock, _ := c.locks.LoadOrStore(name, make(chan struct{}, 1))
	gate := lock.(chan struct{})
	select {
	case gate <- struct{}{}:
		return func() { <-gate }, true
	case <-ctx.Done():
		return nil, false
	}
}

func (c *coverService) findAlbum(ctx context.Context, artist, album string) string {
	root := filepath.Join(c.server.dataDir, "album_covers")
	if err := os.MkdirAll(root, 0777); err != nil {
		return ""
	}
	key := albumCacheKey(artist, album)
	dest, miss := filepath.Join(root, key+".jpg"), filepath.Join(root, key+".miss")
	release, ok := c.acquire(ctx, dest)
	if !ok {
		return ""
	}
	defer release()
	if info, err := os.Stat(dest); err == nil && info.Size() > 1500 {
		return dest
	}
	if info, err := os.Stat(miss); err == nil && time.Since(info.ModTime()) < time.Hour {
		return ""
	}
	a, b := coverHighlight(artist, album)
	select {
	case c.slots <- struct{}{}:
		defer func() { <-c.slots }()
	case <-ctx.Done():
		return ""
	}
	candidate := c.pick(ctx, a, b, false)
	if candidate.Cover != "" && c.download(ctx, candidate.Cover, dest) {
		return dest
	}
	if ctx.Err() == nil {
		_ = os.WriteFile(miss, []byte("1"), 0666)
	}
	return ""
}

func (c *coverService) serveAlbum(w http.ResponseWriter, r *http.Request) {
	query := r.URL.Query()
	artist, album := strings.TrimSpace(queryText(query, "artist", "")), strings.TrimSpace(queryText(query, "album", ""))
	if artist != "" && album != "" {
		if file := c.findAlbum(r.Context(), artist, album); file != "" {
			cache := "public, max-age=604800"
			if queryText(query, "v", "") != "" {
				cache = immutable
			}
			sendAsset(w, r, c.server.thumbnail("album", file, query.Get("w")), "image/jpeg", cache)
			return
		}
	}
	sendEmpty(w, http.StatusNotFound, "public, max-age=300")
}

type auditCoverTask struct {
	key, raw, artist, album, dest string
	item                          bool
}

func (c *coverService) auditTask(ctx context.Context, task auditCoverTask) object {
	release, ok := c.acquire(ctx, task.dest)
	if !ok {
		return nil
	}
	defer release()
	select {
	case c.slots <- struct{}{}:
		defer func() { <-c.slots }()
	case <-ctx.Done():
		return nil
	}
	candidate := c.pick(ctx, task.artist, task.album, task.item)
	verified := candidate.Cover != "" && c.download(ctx, candidate.Cover, task.dest)
	if !verified {
		_ = os.Remove(task.dest)
	}
	result := object{"expectedArtist": task.artist, "expectedAlbum": task.album, "verified": verified, "matchedArtist": nil,
		"matchedAlbum": nil, "source": nil, "score": candidate.Score}
	if candidate.Cover != "" {
		result["matchedArtist"], result["matchedAlbum"], result["source"] = candidate.Artist, candidate.Title, candidate.Source
	}
	if !task.item {
		result["raw"] = task.raw
	}
	return result
}

func (c *coverService) audit(ctx context.Context) (object, error) {
	c.auditMu.Lock()
	defer c.auditMu.Unlock()
	data, err := readJSON[catalogFile](c.server.scan.catalogPath)
	if err != nil {
		return nil, err
	}
	mainCovers, albums := filepath.Join(c.server.dataDir, "covers"), filepath.Join(c.server.dataDir, "album_covers")
	for _, dir := range []string{mainCovers, albums} {
		if err = os.MkdirAll(dir, 0777); err != nil {
			return nil, err
		}
	}
	negative, _ := filepath.Glob(filepath.Join(albums, "*.miss"))
	for _, file := range negative {
		_ = os.Remove(file)
	}
	tasks := make([]auditCoverTask, 0)
	seen := make(map[string]bool)
	var mainCount int
	for _, item := range data.Items {
		id := stringValue(item["id"])
		if !coverFilename.MatchString(id) || id == "." || id == ".." {
			continue
		}
		artist := stringValue(item["artist"])
		raw := highlights(item)
		if len(raw) == 0 {
			continue
		}
		a, b := coverHighlight(artist, raw[0])
		tasks = append(tasks, auditCoverTask{key: id, artist: a, album: b, dest: filepath.Join(mainCovers, id+".jpg"), item: true})
		mainCount++
		for _, title := range raw {
			key := albumCacheKey(artist, title)
			if seen[key] {
				continue
			}
			seen[key] = true
			a, b := coverHighlight(artist, title)
			tasks = append(tasks, auditCoverTask{key: key, raw: title, artist: a, album: b, dest: filepath.Join(albums, key+".jpg")})
		}
	}
	type item struct {
		task   auditCoverTask
		result object
	}
	queue := make(chan auditCoverTask)
	results := make(chan item)
	var work sync.WaitGroup
	for range 3 {
		work.Go(func() {
			for task := range queue {
				results <- item{task, c.auditTask(ctx, task)}
			}
		})
	}
	go func() {
		for _, task := range tasks {
			queue <- task
		}
		close(queue)
		work.Wait()
		close(results)
	}()
	verifiedItems, verifiedAlbums := 0, 0
	itemResults, albumResults := object{}, object{}
	for result := range results {
		if result.task.item {
			itemResults[result.task.key] = result.result
			if result.result["verified"] == true {
				verifiedItems++
			}
		} else {
			albumResults[result.task.key] = result.result
			if result.result["verified"] == true {
				verifiedAlbums++
			}
		}
	}
	summary := object{"itemsVerified": verifiedItems, "itemsTotal": mainCount, "albumsVerified": verifiedAlbums, "albumsTotal": len(tasks) - mainCount,
		"auditedAt": time.Now().Format("2006-01-02 15:04:05")}
	err = writeJSON(filepath.Join(c.server.dataDir, "cover_audit.json"), object{"items": itemResults, "albums": albumResults, "summary": summary}, true)
	return summary, err
}

func (c *coverService) serveEnrich(w http.ResponseWriter, r *http.Request) {
	current, initial := c.server.jobs.record("enrich", "Enriquecendo capas & metadados (iTunes API)", "", "")
	go func() {
		c.server.jobs.update(current, "", "Executando auditoria estrita de capas (Deezer + iTunes + MusicBrainz)...")
		summary, err := c.audit(context.Background())
		if err != nil {
			c.server.jobs.update(current, "error", err.Error())
			return
		}
		result := fmt.Sprintf("Auditoria concluída: %v/%v capas principais e %v/%v álbuns verificados.", summary["itemsVerified"],
			summary["itemsTotal"], summary["albumsVerified"], summary["albumsTotal"])
		c.server.jobs.update(current, "done", result)
	}()
	sendJSON(w, r, http.StatusAccepted, object{"ok": true, "job": initial})
}

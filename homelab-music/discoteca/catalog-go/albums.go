package catalog

import (
	"path"
	"regexp"
	"slices"
	"strings"
)

var (
	albumStopWords    = strings.Fields("a an the of and in on to for at by with o os as de do da dos das e em no na nos nas vol volume pt part parte explicit clean deluxe edition special remaster remastered anniversary limited super expanded")
	leadingArticle    = strings.Fields("the a an o os as")
	albumApostrophe   = strings.NewReplacer("'", "", "’", "", "‘", "", "`", "", "´", "")
	highlightSuffix   = regexp.MustCompile(`^(.*?)\s*\([^()]+\)\s*$`)
	highlightEllipsis = regexp.MustCompile(`(?:\.\.\.|…)\s*$`)
	numberedAlbumWord = regexp.MustCompile(`^[a-z]{1,2}\d+$`)
	discFolder        = regexp.MustCompile(`(?i)^(?:disc|cd|disk)\s*\d+$`)
	discographyPack   = regexp.MustCompile(`(?i)discograf|discograph|complete|studio albums`)
)

func highlightTitle(raw string) (string, bool) {
	raw = strings.TrimSpace(raw)
	if parts := highlightSuffix.FindStringSubmatch(raw); len(parts) == 2 {
		raw = parts[1]
	}
	return strings.TrimSpace(highlightEllipsis.ReplaceAllString(raw, "")), highlightEllipsis.MatchString(raw)
}

func albumTokens(normalized string) []string {
	var kept []string
	for _, word := range strings.Fields(normalized) {
		if !slices.Contains(albumStopWords, word) {
			kept = append(kept, word)
		}
	}
	return kept
}

func albumAcronyms(raw string) []string {
	words := strings.Fields(normalizedText(albumApostrophe.Replace(albumParentheses.ReplaceAllString(raw, " "))))
	if len(words) < 2 {
		return nil
	}
	variants := [][]string{words}
	if len(words) > 2 && slices.Contains(leadingArticle, words[0]) {
		variants = append(variants, words[1:])
	}
	var acronyms []string
	for _, variant := range variants {
		var letters strings.Builder
		for _, word := range variant {
			if numberedAlbumWord.MatchString(word) {
				letters.WriteString(word)
			} else {
				letters.WriteByte(word[0])
			}
		}
		if letters.Len() >= 3 {
			acronyms = append(acronyms, letters.String())
		}
	}
	return acronyms
}

func folderAlbumSegment(raw string) string {
	raw = path.Clean(strings.ReplaceAll(raw, "\\", "/"))
	for strings.Contains(raw, "/") && discFolder.MatchString(strings.TrimSpace(path.Base(raw))) {
		raw = path.Dir(raw)
	}
	return path.Base(raw)
}

func albumTextMatches(target string, prefix bool, raw string) bool {
	left := normalizedText(albumApostrophe.Replace(target))
	raw = strings.TrimSpace(albumTrailingYear.ReplaceAllString(raw, ""))
	right := normalizedText(albumApostrophe.Replace(raw))
	if left == "" || right == "" {
		return false
	}
	if left == right || (prefix && len(left) >= 5 && strings.HasPrefix(right, left)) {
		return true
	}
	if (len(left) >= 4 && strings.Contains(" "+right+" ", " "+left+" ")) ||
		(len(right) >= 4 && strings.Contains(" "+left+" ", " "+right+" ")) {
		return true
	}
	lt, rt := albumTokens(left), albumTokens(right)
	if len(lt) >= 2 && len(rt) > 0 && !slices.ContainsFunc(lt, func(word string) bool { return !slices.Contains(rt, word) }) {
		return true
	}
	if len(lt) == 1 && len(lt[0]) >= 4 && slices.Contains(rt, lt[0]) && (len(rt) <= 3 || strings.HasPrefix(right, lt[0])) {
		return true
	}
	return len(left) >= 4 && !strings.Contains(left, " ") && slices.Contains(albumAcronyms(raw), left)
}

func matchItemAlbums(item object, nd []object, folders []libraryFolder, pending []pendingEntry) object {
	matches := object{}
	for _, raw := range highlights(item) {
		title, prefix := highlightTitle(raw)
		entry := object{"present": false, "pending": false}
		for _, album := range nd {
			if albumTextMatches(title, prefix, stringValue(album["name"])) {
				entry["present"] = true
				entry["navidromeUrl"] = album["url"]
				entry["songCount"] = album["songCount"]
				break
			}
		}
		for _, folder := range folders {
			if albumTextMatches(title, prefix, folderAlbumSegment(folder.path)) {
				entry["present"] = true
				entry["folder"] = folder.path
				break
			}
		}
		if entry["present"] == false {
			i := slices.IndexFunc(pending, func(item pendingEntry) bool { return albumTextMatches(title, prefix, item.Name) })
			if i < 0 {
				i = slices.IndexFunc(pending, func(item pendingEntry) bool { return discographyPack.MatchString(item.Name) })
			}
			if i >= 0 {
				entry["pending"] = true
				entry["pendingSource"] = pending[i].Source
				entry["pendingName"] = pending[i].Name
			}
		}
		matches[raw] = entry
	}
	return matches
}

func highlights(item object) []string {
	values, _ := item["highlights"].([]any)
	if len(values) == 0 {
		return []string{stringValue(item["title"])}
	}
	result := make([]string, 0, len(values))
	for _, raw := range values {
		if name, ok := raw.(string); ok {
			result = append(result, name)
		}
	}
	return result
}

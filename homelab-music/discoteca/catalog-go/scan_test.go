package catalog

import (
	"encoding/json"
	"fmt"
	"net/http"
	"path/filepath"
	"strings"
	"testing"
)

func TestAlbumMatching(t *testing.T) {
	for _, example := range []struct {
		have, wanted    string
		prefix, matches bool
	}{
		{"What’s Going On", "What's Going On", false, true},
		{"Sibérie m’était contéee (2004)", "Sibérie m'était contéee", false, true},
		{"Raio X do Brasil", "Raio X Brasil", false, true},
		{"The Marshall Mathers LP2", "MMLP2", false, true},
		{"Music to Be Murdered By (explicit)", "MTBMB", false, true},
		{"O Glorioso Retorno de Quem Nunca Esteve Aqui", "O Glorioso Retorno", true, true},
		{"Hybrid Theory", "From Zero", false, false},
	} {
		if result := albumTextMatches(example.wanted, example.prefix, example.have); result != example.matches {
			t.Errorf("matching %q and %q: got %t, want %t", example.wanted, example.have, result, example.matches)
		}
	}
	if got := folderAlbumSegment("Michael Jackson/HIStory_ Greatest Hits, Vol. 1 (1995)/Disc 01"); got != "HIStory_ Greatest Hits, Vol. 1 (1995)" {
		t.Errorf("album folder: %q", got)
	}
}

func TestScanAndCatalogMerge(t *testing.T) {
	s, data, music := testServer(t)
	s.scan.inboxDir = filepath.Join(data, "inbox")
	s.scan.transmissionDir = filepath.Join(data, "transmission")
	s.scan.downloadsDir = filepath.Join(data, "downloads")
	fixtureFile(t, filepath.Dir(s.scan.catalogPath), "catalogo.json", `{"title":"Curadoria teste","items":[
		{"id":"item","artist":"Racionais MC's","title":"Discografia","defaultSelected":true,"highlights":["Raio X Brasil (1993)","Sobrevivendo no Inferno (1997)","Cores & Valores (2014)"]},
		{"id":"pending","artist":"Artista Pendente","title":"Primeiro"},
		{"id":"absent","artist":"Outro","title":"Ausente"}]}`)
	fixtureFile(t, data, "estado.json", `{"items":{"item":{"notes":"Anotação","selected":false,"albums":{"Raio X Brasil (1993)":{"selected":true}}}}}`)
	fixtureFile(t, data, "metadata_cache.json", `{"item":{"source":"Fixture"}}`)
	fixtureFile(t, data, "covers/item.jpg", "cover")
	fixtureFile(t, music, "Racionais MC's/Sobrevivendo no Inferno (1997)/CD 01/song.FLAC", "A")
	fixtureFile(t, music, "Podcasts/ignore.mp3", "skip")
	fixtureFile(t, music, "Playlists/ignore.mp3", "skip")
	fixtureFile(t, s.scan.inboxDir, "Artista Pendente - Primeiro/song.flac", "B")
	fixtureFile(t, s.scan.inboxDir, ".import-status.log", "Beets importado")
	torrent := "Racionais MC's - Cores e Valores (2014) [FLAC]"
	fixtureFile(t, s.scan.transmissionDir, "test.resume", fmt.Sprintf("4:name%d:%s", len(torrent), torrent))

	mockPlayback(t, s, func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/rest/getAlbumList2.view" || r.URL.Query().Get("type") != "alphabeticalByArtist" {
			t.Errorf("unexpected album request %s", r.URL)
		}
		fmt.Fprint(w, `{"subsonic-response":{"albumList2":{"album":[
			{"id":"raiox","name":"Raio X do Brasil","artist":"Racionais MC's","songCount":8},
			{"id":"pod","name":"Podcast","artist":"Racionais MC's","genre":"Podcast"}]}}}`)
	})
	s.scan.navidrome = s.playback.navidrome
	s.scan.navidrome.public = "https://mesh.example:8470"

	w := call(s, "GET", "/api/storage", "", nil)
	if got := jsonResponse(t, w, 200); got["trackCount"] != json.Number("1") || positiveNumber(got["totalBytes"]) <= 0 {
		t.Fatalf("storage: %s", w.Body)
	}
	w = call(s, "POST", "/api/scan", "", nil)
	if got := stateChild(jsonResponse(t, w, 200), "scan"); got["navidromeAlbums"] != json.Number("1") || got["serverPending"] != json.Number("2") || got["localAudioFiles"] != json.Number("1") {
		t.Fatalf("scan output: %s", w.Body)
	}

	first := call(s, "GET", "/api/catalog", "", nil)
	got := jsonResponse(t, first, 200)
	if got["title"] != "Curadoria teste" || got["importLog"] != "Beets importado" || got["navidromeUrl"] != "https://mesh.example:8470" {
		t.Fatalf("catalog output: %s", first.Body)
	}
	items := asObjects(got["items"])
	if len(items) != 3 || items[0]["status"] != "salvo" || items[0]["notes"] != "Anotação" || items[0]["selected"] != false ||
		items[1]["status"] != "baixando" || items[2]["status"] != "a_baixar" {
		t.Fatalf("catalog item merge: %+v", items)
	}
	if items[0]["hasCover"] != true || !strings.HasPrefix(stringValue(items[0]["coverUrl"]), "/covers/item.jpg?v=") {
		t.Fatalf("catalog cover: %v", items[0]["coverUrl"])
	}
	local := stateChild(items[0], "localFiles")
	albums := stateChild(local, "albums")
	if stateChild(albums, "Raio X Brasil (1993)")["songCount"] != json.Number("8") ||
		stateChild(albums, "Sobrevivendo no Inferno (1997)")["folder"] != "Racionais MC's/Sobrevivendo no Inferno (1997)/CD 01" ||
		stateChild(albums, "Cores & Valores (2014)")["pendingSource"] != "transmission" {
		t.Fatalf("album matches: %+v", albums)
	}
	match := map[string]string{"If-None-Match": first.Header().Get("ETag")}
	w = call(s, "GET", "/api/catalog", "", match)
	if w.Code != 304 || w.Header().Get("Vary") != "Accept-Encoding" {
		t.Fatalf("catalog cache: %d %v", w.Code, w.Header())
	}
	w = call(s, "POST", "/api/item/state", `{"id":"item","status":"manual"}`, jsonHeader)
	if w.Code != 200 {
		t.Fatalf("state update: %d %s", w.Code, w.Body)
	}
	w = call(s, "GET", "/api/catalog", "", match)
	if got := asObjects(jsonResponse(t, w, 200)["items"]); got[0]["status"] != "manual" {
		t.Fatalf("catalog stale after state update: %s", w.Body)
	}
}

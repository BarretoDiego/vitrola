package catalog

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"testing"
)

func TestPairingInteroperatesWithLegacySQLiteCLI(t *testing.T) {
	python, err := exec.LookPath("python3")
	if err != nil {
		t.Skip("legacy compatibility check requires Python")
	}
	s, _, _ := testServer(t)
	s.passwordRequired = true
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		query := r.URL.Query()
		if r.URL.Path == "/rest/setRating.view" {
			if query.Get("id") != "demo" || query.Get("rating") != "4" || query.Get("apiKey") != "" || query.Get("unknown") != "" {
				t.Errorf("Navidrome rating request: %v", r.URL)
			}
			fmt.Fprint(w, `{"subsonic-response":{"status":"ok"}}`)
			return
		}
		if r.URL.Path != "/rest/stream.view" || query.Get("u") != "fixture" || query.Get("id") != "demo" || query.Get("apiKey") != "" ||
			query.Get("unknown") != "" || len(query.Get("t")) != 32 || r.Header.Get("Range") != "bytes=2-4" {
			t.Errorf("Navidrome request: %v %v", r.URL, r.Header)
		}
		w.Header().Set("Content-Type", "audio/flac")
		w.Header().Set("Content-Range", "bytes 2-4/8")
		w.WriteHeader(206)
		fmt.Fprint(w, "aCc")
	}))
	defer upstream.Close()
	s.pairing.upstream, s.pairing.user, s.pairing.pass = upstream.URL, "fixture", "fixture"
	if err := s.configureSuite(suitePairingConfig{}); err != nil {
		t.Fatal(err)
	}

	legacy := func(args ...string) []byte {
		t.Helper()
		command := exec.Command(python, append([]string{"../pairing.py", "--store", s.pairing.store}, args...)...)
		command.Env = append(os.Environ(), "PYTHONDONTWRITEBYTECODE=1", "NAVIDROME_INTERNAL="+upstream.URL, "DISCOTECA_PAIR_USER=fixture", "DISCOTECA_PAIR_PASSWORD=fixture")
		output, err := command.CombinedOutput()
		if err != nil {
			t.Fatalf("legacy CLI %s: %v %s", args[0], err, output)
		}
		return output
	}
	var invite struct{ URL string }
	if err := json.Unmarshal(legacy("invite", "https://fixture.example"), &invite); err != nil {
		t.Fatal(err)
	}
	link, err := url.Parse(invite.URL)
	if err != nil {
		t.Fatal(err)
	}
	fields, err := url.ParseQuery(link.Fragment)
	if err != nil {
		t.Fatal(err)
	}
	secret := fields.Get("pair")
	const nonce = "ffeeddccbbaa99887766554433221100"
	claimPath := "/api/pair/v1/claims"
	body := fmt.Sprintf(`{"secret":%q,"nonce":%q,"device":"Device"}`, secret, nonce)
	w := call(s, "POST", claimPath, body, jsonHeader)
	data := jsonResponse(t, w, 201)
	id := stringValue(data["requestId"])
	if retry := jsonResponse(t, call(s, "POST", claimPath, body, jsonHeader), 201); retry["requestId"] != id || retry["code"] != data["code"] {
		t.Fatalf("duplicate claim: %v != %v", retry, data)
	}
	requestPath := claimPath + "/" + id
	headers := map[string]string{"X-Pair-Secret": secret}
	if pending := jsonResponse(t, call(s, "GET", requestPath, "", headers), 200); pending["status"] != "pending" {
		t.Fatalf("pending request: %v", pending)
	}
	if out := legacy("approve", id); !strings.Contains(string(out), "approved") {
		t.Fatalf("legacy approval: %s", out)
	}
	approved := jsonResponse(t, call(s, "GET", requestPath, "", headers), 200)
	key := stringValue(approved["key"])
	if !pairDeviceKey.MatchString(key) || approved["catalog"] != true {
		t.Fatalf("approved keys missing")
	}
	stream := "/paired/rest/stream.view?id=demo&apiKey=" + key + "&unknown=discard"
	w = call(s, "GET", stream, "", map[string]string{"Range": "bytes=2-4"})
	if w.Code != 206 || w.Body.String() != "aCc" || w.Header().Get("Content-Range") != "bytes 2-4/8" {
		t.Fatalf("paired audio: %d %v %s", w.Code, w.Header(), w.Body)
	}
	if w := call(s, "GET", "/paired/rest/setRating.view?id=demo&rating=4&unknown=discard&apiKey="+key, "", nil); w.Code != 200 {
		t.Fatalf("legacy owner rating: %d %s", w.Code, w.Body)
	}
	w = call(s, "POST", requestPath+"/ack", "{}", headers)
	if result := jsonResponse(t, w, 200); result["status"] != "approved" || result["key"] != nil {
		t.Fatalf("acknowledgment: %v", result)
	}
	if result := jsonResponse(t, call(s, "GET", requestPath, "", headers), 200); result["key"] != nil {
		t.Fatalf("temporary key was still present")
	}
	legacy("revoke", id)
	if w := call(s, "GET", stream, "", map[string]string{"Range": "bytes=2-4"}); w.Code != 401 {
		t.Fatalf("revocation: %d %s", w.Code, w.Body)
	}
}

func TestParallelPairingClaimUsesOneRequest(t *testing.T) {
	s, _, _ := testServer(t)
	ctx := context.Background()
	const secret = "00112233445566778899aabbccddeeff"
	const nonce = "ffeeddccbbaa99887766554433221100"
	err := s.pairing.txn(ctx, func(q *sql.Tx, now int64) error {
		_, err := q.ExecContext(ctx, "INSERT INTO invites(hash,expires)VALUES(?,?)", pairDigest(secret), now+600)
		return err
	})
	if err != nil {
		t.Fatal(err)
	}
	var requests sync.WaitGroup
	results := make(chan string, 8)
	for range 8 {
		requests.Go(func() {
			input := fmt.Sprintf(`{"secret":%q,"nonce":%q}`, secret, nonce)
			res := call(s, "POST", "/api/pair/v1/claims", input, jsonHeader)
			body, err := decodeObject(res.Body.Bytes())
			if res.Code != 201 || err != nil || body["code"] != "557775" {
				t.Errorf("parallel claim: %d %s", res.Code, res.Body)
				return
			}
			results <- stringValue(body["requestId"])
		})
	}
	requests.Wait()
	close(results)
	var id string
	for found := range results {
		if id == "" {
			id = found
		}
		if found == "" || found != id {
			t.Fatal("duplicate request IDs")
		}
	}
	info, err := os.Stat(filepath.Join(filepath.Dir(s.pairing.store), "pairing.sqlite3"))
	if err != nil || info.Mode().Perm() != 0600 {
		t.Fatalf("pairing DB mode: %v, err=%v", info, err)
	}
}

package catalog

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"selfstream.org/vitrola/catalog/internal/discovery"
	pairingv2 "selfstream.org/vitrola/catalog/internal/pairingv2"
)

func TestSuitePairingDiscoveryAndDeviceLifecycle(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/rest/star.view" {
			if r.URL.Query().Get("id") != "song" || r.URL.Query().Get("u") != "fixture" || r.URL.Query().Has("apiKey") {
				t.Errorf("unexpected star request: %s", r.URL.RawQuery)
			}
			_, _ = fmt.Fprint(w, `{"subsonic-response":{"status":"ok"}}`)
			return
		}
		if r.URL.Path != "/rest/stream.view" || r.URL.Query().Get("id") != "song" ||
			r.URL.Query().Get("u") != "fixture" || r.Header.Get("Authorization") != "" ||
			r.URL.Query().Has("apiKey") || r.Header.Get("Range") != "bytes=0-4" {
			t.Errorf("unexpected media request: %s", r.URL.Path)
		}
		w.Header().Set("Content-Range", "bytes 0-4/10")
		w.WriteHeader(http.StatusPartialContent)
		_, _ = fmt.Fprint(w, "audio")
	}))
	t.Cleanup(upstream.Close)

	data := t.TempDir()
	adminToken := strings.Repeat("a", 64)
	t.Setenv("DATA_DIR", data)
	t.Setenv("NAVIDROME_INTERNAL", upstream.URL)
	t.Setenv("DISCOTECA_PAIR_USER", "fixture")
	t.Setenv("DISCOTECA_PAIR_PASSWORD", "test-credential")
	t.Setenv("DISCOTECA_PAIR_ADMIN_TOKEN", adminToken)
	t.Setenv("DISCOTECA_PAIR_URLS", "https://music.example.org:8475, https://192.168.0.10:8475")
	t.Setenv("DISCOTECA_PAIR_TLS_FP", strings.Repeat("b", 64))
	t.Setenv("DISCOTECA_SERVER_NAME", "Vitrola Fixture")

	start := func() *server {
		t.Helper()
		s, _, _, err := serviceFromEnv()
		if err != nil {
			t.Fatal(err)
		}
		return s
	}
	s := start()
	reply := call(s, "GET", discovery.ManifestPath, "", nil)
	jsonResponse(t, reply, http.StatusOK)
	manifest, err := discovery.ParseServiceManifest(reply.Body.Bytes())
	if err != nil {
		t.Fatal(err)
	}
	if manifest.App != "vitrola" || manifest.Suite != "selfstream" || manifest.Pairing.Version != 2 ||
		manifest.Pairing.Scheme != "vitrola://pair" || manifest.Pairing.ClaimPath != "/v1/pair/claim" ||
		!slices.Contains(manifest.Capabilities, "paired-opensubsonic") {
		t.Fatalf("Vitrola discovery: %+v", manifest)
	}
	if strings.Contains(reply.Body.String(), "test-credential") || strings.Contains(reply.Body.String(), adminToken) {
		t.Fatal("discovery exposed a private credential")
	}
	if health := jsonResponse(t, call(s, "GET", manifest.HealthPath, "", nil), http.StatusOK); health["ok"] != true {
		t.Fatalf("health: %v", health)
	}
	if old := jsonResponse(t, call(s, "GET", pairRoot+"health", "", nil), http.StatusOK); positiveNumber(old["version"]) != 1 {
		t.Fatalf("legacy pairing health: %v", old)
	}
	if code, err := pairingv2.ComputeVerificationCode(pairingv2.TestVector.Secret, pairingv2.TestVector.Nonce); err != nil || code != "625877" {
		t.Fatalf("suite HMAC vector failed")
	}

	const secretPath = "/v1/admin/pair/secret"
	jsonResponse(t, call(s, "POST", secretPath, "", nil), http.StatusForbidden)
	relayed := httptest.NewRequest("POST", secretPath, nil)
	relayed.RemoteAddr = "127.0.0.1:45421"
	relayed.Header.Set("X-Forwarded-For", "203.0.113.11")
	relayedReply := httptest.NewRecorder()
	s.ServeHTTP(relayedReply, relayed)
	jsonResponse(t, relayedReply, http.StatusForbidden)

	admin := map[string]string{"Authorization": "Bearer " + adminToken}
	const nonce = "0123456789abcdef"
	for _, profile := range []struct {
		name, options string
		mediaStatus   int
	}{
		{name: "owner", options: `{"role":"owner"}`, mediaStatus: http.StatusPartialContent},
		{name: "friend without library", options: `{"role":"friend"}`, mediaStatus: http.StatusForbidden},
		{name: "friend with library", options: `{"role":"friend","user":{"scopes":["library:read"]}}`, mediaStatus: http.StatusPartialContent},
	} {
		t.Run(profile.name, func(t *testing.T) {
			created := jsonResponse(t, call(s, "POST", secretPath, "", admin), http.StatusCreated)
			secret := stringValue(created["secret"])
			invite, err := pairingv2.ParsePairingURI(stringValue(created["uri"]))
			if err != nil || invite.Pair != secret || invite.Name != "Vitrola Fixture" ||
				!slices.Equal(invite.URLs, []string{"https://music.example.org:8475", "https://192.168.0.10:8475"}) ||
				invite.FP != strings.Repeat("b", 64) {
				t.Fatalf("canonical invite invalid: %v", err)
			}
			expectedCode, err := pairingv2.ComputeVerificationCode(secret, nonce)
			if err != nil {
				t.Fatal(err)
			}
			body := fmt.Sprintf(`{"secret":%q,"nonce":%q,"device":"Tablet","platform":"android"}`, secret, nonce)
			claim := jsonResponse(t, call(s, "POST", manifest.Pairing.ClaimPath, body, jsonHeader), http.StatusAccepted)
			id := stringValue(claim["requestId"])
			if len(id) != 32 || claim["code"] != expectedCode || positiveNumber(claim["expiresInSec"]) != 120 {
				t.Fatalf("claim receipt: %v", claim)
			}
			pending := jsonResponse(t, call(s, "GET", "/v1/admin/pair/pending", "", admin), http.StatusOK)
			requests := asObjects(pending["pending"])
			if len(requests) != 1 || requests[0]["requestId"] != id || requests[0]["device"] != "Tablet" || requests[0]["code"] != expectedCode {
				t.Fatalf("pending approvals: %v", pending)
			}
			pollPath := manifest.Pairing.ClaimPath + "/" + id
			secretHeader := map[string]string{"X-Pair-Secret": secret}
			jsonResponse(t, call(s, "GET", pollPath+"?secret="+secret, "", nil), http.StatusNotFound)
			if before := jsonResponse(t, call(s, "GET", pollPath, "", secretHeader), http.StatusOK); before["status"] != "pending" {
				t.Fatalf("pending poll: %v", before)
			}

			approvePath := "/v1/admin/pair/approve/" + id
			approved := jsonResponse(t, call(s, "POST", approvePath, profile.options, admin), http.StatusOK)
			credentials := jsonResponse(t, call(s, "GET", pollPath, "", secretHeader), http.StatusOK)
			token, deviceID := stringValue(credentials["token"]), stringValue(credentials["deviceId"])
			if !pairingv2.IsValidDeviceTokenHex(token) || deviceID != stateChild(approved, "device")["id"] {
				t.Fatal("approved credentials missing")
			}
			requestHeaders := map[string]string{"Authorization": "Bearer " + token, "Range": "bytes=0-4"}
			me := jsonResponse(t, call(s, "GET", "/v1/pair", "", requestHeaders), http.StatusOK)
			if me["deviceId"] != deviceID || me["app"] != "vitrola" || me["name"] != "Vitrola Fixture" {
				t.Fatalf("paired device identity: %v", me)
			}
			if again := jsonResponse(t, call(s, "GET", pollPath, "", secretHeader), http.StatusOK); again["token"] != token {
				t.Fatal("token was not redelivered before ACK")
			}
			jsonResponse(t, call(s, "POST", pollPath+"/ack", "", secretHeader), http.StatusOK)
			if acked := jsonResponse(t, call(s, "GET", pollPath, "", secretHeader), http.StatusOK); acked["token"] != nil || acked["status"] != "approved" {
				t.Fatal("token still delivered after ACK")
			}

			store := filepath.Join(data, "devices.json")
			persisted, err := os.ReadFile(store)
			if err != nil {
				t.Fatal(err)
			}
			st, err := os.Stat(store)
			if err != nil || st.Mode().Perm() != 0600 || strings.Contains(string(persisted), token) ||
				!strings.Contains(string(persisted), pairingv2.SHA256Hex(token)) {
				t.Fatal("unsafe persisted device data")
			}

			s = start()
			jsonResponse(t, call(s, "GET", "/v1/pair", "", requestHeaders), http.StatusOK)
			const stream = "/paired/rest/stream.view?id=song"
			audio := call(s, "GET", stream, "", requestHeaders)
			if audio.Code != profile.mediaStatus || (audio.Code == http.StatusPartialContent && audio.Body.String() != "audio") {
				t.Fatalf("paired media: %d %s", audio.Code, audio.Body)
			}
			jsonResponse(t, call(s, "GET", stream+"&apiKey="+token, "", nil), http.StatusUnauthorized)
			if profile.mediaStatus == http.StatusPartialContent {
				jsonResponse(t, call(s, "GET", "/paired/rest/deletePlaylist.view?id=demo", "", requestHeaders), http.StatusForbidden)
				starStatus := http.StatusForbidden
				if profile.name == "owner" {
					starStatus = http.StatusOK
				}
				if star := call(s, "GET", "/paired/rest/star.view?id=song", "", requestHeaders); star.Code != starStatus {
					t.Fatalf("paired star: %d %s", star.Code, star.Body)
				}
			}
			adminStatus := http.StatusForbidden
			if profile.name == "owner" {
				adminStatus = http.StatusOK
			}
			jsonResponse(t, call(s, "GET", "/v1/admin/devices", "", requestHeaders), adminStatus)
			jsonResponse(t, call(s, "DELETE", "/v1/admin/devices/"+deviceID, "", admin), http.StatusOK)
			jsonResponse(t, call(s, "GET", "/v1/pair", "", requestHeaders), http.StatusUnauthorized)
			jsonResponse(t, call(s, "GET", stream, "", requestHeaders), http.StatusUnauthorized)
		})
	}
}

func TestSuitePairingRejectsUnsafeConfig(t *testing.T) {
	for _, scenario := range []struct {
		name   string
		config suitePairingConfig
	}{
		{name: "weak admin token", config: suitePairingConfig{adminToken: "too-short"}},
		{name: "plain HTTP", config: suitePairingConfig{urls: []string{"http://music.example.org"}}},
		{name: "LAN without fingerprint", config: suitePairingConfig{urls: []string{"https://192.168.0.10"}}},
		{name: "embedded credentials", config: suitePairingConfig{urls: []string{"https://user:password@music.example.org"}}},
		{name: "non-origin route", config: suitePairingConfig{urls: []string{"https://music.example.org/path"}}},
	} {
		t.Run(scenario.name, func(t *testing.T) {
			s, _, _ := testServer(t)
			if err := s.configureSuite(scenario.config); err == nil || s.suite != nil {
				t.Fatal("unsafe suite config was accepted")
			}
		})
	}
}

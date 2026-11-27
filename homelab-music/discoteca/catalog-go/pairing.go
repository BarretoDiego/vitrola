package catalog

import (
	"context"
	"crypto/hmac"
	"crypto/md5"
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	_ "embed"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"mime"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"syscall"
	"time"
	"unicode"

	_ "modernc.org/sqlite"

	pairingv2 "selfstream.org/vitrola/catalog/internal/pairingv2"
)

const pairRoot = "/api/pair/v1/"
const pairedMediaRoot = "/paired/rest/"

const pairSchema = `
CREATE TABLE IF NOT EXISTS invites (
	hash TEXT PRIMARY KEY, expires INTEGER NOT NULL, used INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS requests (
	id TEXT PRIMARY KEY, invite TEXT NOT NULL, nonce TEXT NOT NULL, device TEXT NOT NULL,
	code TEXT NOT NULL, expires INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'pending',
	delivery INTEGER, UNIQUE(invite, nonce)
);
CREATE TABLE IF NOT EXISTS devices (
	id TEXT PRIMARY KEY, name TEXT NOT NULL, token TEXT NOT NULL UNIQUE, created INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS signing (key TEXT PRIMARY KEY);
`

var (
	pairSecret    = regexp.MustCompile(`^[0-9a-f]{32}$`)
	pairDeviceKey = regexp.MustCompile(`^[0-9a-f]{64}$`)
	pairClaimPath = regexp.MustCompile(`^/api/pair/v1/claims/([a-f0-9]{24})(/ack)?$`)
	pairMediaPath = regexp.MustCompile(`^/paired/rest/([A-Za-z0-9]+)\.view$`)
)

var pairedEndpoints = map[string][]string{
	"ping": {}, "search3": {"query", "artistCount", "artistOffset", "albumCount", "albumOffset", "songCount", "songOffset"},
	"getAlbumList2": {"type", "size", "offset", "fromYear", "toYear", "genre"}, "getArtists": {},
	"getAlbum": {"id"}, "getArtist": {"id"}, "getSong": {"id"}, "getLyricsBySongId": {"id"},
	"getInternetRadioStations": {}, "getCoverArt": {"id", "size"},
	"stream": {"id", "format", "maxBitRate", "timeOffset"}, "download": {"id"},
}

// ownerEndpoints write the owner's own annotations (likes, ratings, plays).
// Every paired device shares the owner's Navidrome account, so friends stay
// read-only and never change the owner's library state.
var ownerEndpoints = map[string][]string{
	"star": {"id", "albumId", "artistId"}, "unstar": {"id", "albumId", "artistId"},
	"setRating": {"id", "rating"}, "getStarred2": {}, "scrobble": {"id", "time", "submission"},
}

//go:embed pairing.html
var pairPage []byte

type pairing struct {
	store, instance, upstream, user, pass string
	http                                  *http.Client
	suiteDevices                          *pairingv2.Server
}

func newPairing(dataDir string) *pairing {
	transport := http.DefaultTransport.(*http.Transport).Clone()
	transport.Proxy = nil
	transport.ResponseHeaderTimeout = 20 * time.Second
	return &pairing{
		store: filepath.Join(dataDir, "pairing.sqlite3"), instance: secureHex(16),
		http: &http.Client{Transport: transport, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }},
	}
}

func secureHex(bytes int) string {
	key := make([]byte, bytes)
	_, _ = rand.Read(key)
	return hex.EncodeToString(key)
}

func pairDigest(raw string) string {
	sum := sha256.Sum256([]byte(raw))
	return hex.EncodeToString(sum[:])
}

func pairMAC(key, value string) ([]byte, error) {
	raw, err := hex.DecodeString(key)
	if err != nil {
		return nil, err
	}
	h := hmac.New(sha256.New, raw)
	h.Write([]byte(value))
	return h.Sum(nil), nil
}

func pairName(value any) string {
	raw, _ := value.(string)
	clean := strings.Map(func(ch rune) rune {
		if unicode.Is(unicode.C, ch) {
			return -1
		}
		return ch
	}, raw)
	chars := []rune(strings.TrimSpace(clean))
	if len(chars) == 0 {
		return "Discoteca"
	}
	return string(chars[:min(len(chars), 64)])
}

type pairError struct {
	code    int
	message string
}

func (e pairError) Error() string { return e.message }

func (p *pairing) db(mode string) (*sql.DB, error) {
	full, err := filepath.Abs(p.store)
	if err != nil {
		return nil, err
	}
	uri := url.URL{Scheme: "file", Path: full}
	options := url.Values{"mode": {mode}, "_pragma": {"busy_timeout(10000)"}, "_txlock": {"immediate"}}
	uri.RawQuery = options.Encode()
	return sql.Open("sqlite", uri.String())
}

func (p *pairing) txn(ctx context.Context, apply func(*sql.Tx, int64) error) error {
	if err := os.MkdirAll(filepath.Dir(p.store), 0700); err != nil {
		return err
	}
	handle, err := os.OpenFile(p.store, os.O_CREATE|os.O_WRONLY|syscall.O_NOFOLLOW, 0600)
	if err != nil {
		return err
	}
	chmodErr := handle.Chmod(0600)
	closeErr := handle.Close()
	if err = errors.Join(chmodErr, closeErr); err != nil {
		return err
	}
	db, err := p.db("rw")
	if err != nil {
		return err
	}
	defer db.Close()
	if _, err = db.ExecContext(ctx, pairSchema); err != nil {
		return err
	}

	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	now := time.Now().Unix()
	if _, err = tx.ExecContext(ctx, "DELETE FROM invites WHERE expires <= ?", now); err != nil {
		return err
	}
	if _, err = tx.ExecContext(ctx, "DELETE FROM requests WHERE expires <= ? AND COALESCE(delivery,0) <= ?", now, now); err != nil {
		return err
	}
	if err = apply(tx, now); err != nil {
		return err
	}
	return tx.Commit()
}

func (p *pairing) claim(ctx context.Context, body object) (object, error) {
	secret, _ := body["secret"].(string)
	nonce, _ := body["nonce"].(string)
	if !pairSecret.MatchString(secret) || !pairSecret.MatchString(nonce) {
		return nil, pairError{http.StatusBadRequest, "Convite inválido."}
	}
	invite := pairDigest(secret)
	var id, code string
	err := p.txn(ctx, func(tx *sql.Tx, now int64) error {
		err := tx.QueryRowContext(ctx, "SELECT id,code FROM requests WHERE invite=? AND nonce=?", invite, nonce).Scan(&id, &code)
		if err == nil {
			return nil
		}
		if !errors.Is(err, sql.ErrNoRows) {
			return err
		}
		var expire int64
		var used bool
		err = tx.QueryRowContext(ctx, "SELECT expires,used FROM invites WHERE hash=?", invite).Scan(&expire, &used)
		if errors.Is(err, sql.ErrNoRows) || (err == nil && used) {
			return pairError{http.StatusGone, "Convite vencido ou já utilizado. Gere outro no servidor."}
		}
		if err != nil {
			return err
		}
		var requests int
		if err = tx.QueryRowContext(ctx, "SELECT count(*) FROM requests WHERE invite=?", invite).Scan(&requests); err != nil {
			return err
		}
		if requests >= 5 {
			return pairError{http.StatusTooManyRequests, "Muitas tentativas neste convite. Gere outro no servidor."}
		}
		id = secureHex(12)
		mac, err := pairMAC(secret, nonce)
		if err != nil {
			return err
		}
		code = fmt.Sprintf("%06d", binary.BigEndian.Uint32(mac[:4])%1_000_000)
		_, err = tx.ExecContext(ctx, "INSERT INTO requests(id,invite,nonce,device,code,expires) VALUES (?,?,?,?,?,?)",
			id, invite, nonce, pairName(body["device"]), code, min(expire, now+120))
		return err
	})
	return object{"requestId": id, "code": code}, err
}

func (p *pairing) result(ctx context.Context, id, secret string, ack bool) (object, error) {
	if !pairSecret.MatchString(secret) {
		return nil, pairError{http.StatusBadRequest, "Pedido inválido."}
	}
	out := object{}
	err := p.txn(ctx, func(tx *sql.Tx, now int64) error {
		var nonce, status string
		var delivery sql.NullInt64
		err := tx.QueryRowContext(ctx, "SELECT nonce,status,delivery FROM requests WHERE id=? AND invite=?", id, pairDigest(secret)).Scan(&nonce, &status, &delivery)
		if errors.Is(err, sql.ErrNoRows) {
			return pairError{http.StatusGone, "Pedido vencido ou inválido."}
		}
		if err != nil {
			return err
		}
		out["status"] = status
		if status != "approved" {
			return nil
		}
		if ack {
			_, err = tx.ExecContext(ctx, "UPDATE requests SET delivery=NULL WHERE id=?", id)
			return err
		}
		if !delivery.Valid || delivery.Int64 <= now {
			return nil
		}
		var signing string
		err = tx.QueryRowContext(ctx, "SELECT key FROM signing").Scan(&signing)
		if errors.Is(err, sql.ErrNoRows) {
			signing = secureHex(32)
			_, err = tx.ExecContext(ctx, "INSERT INTO signing VALUES (?)", signing)
		}
		if err != nil {
			return err
		}
		key, err := pairMAC(signing, id+":"+nonce)
		if err != nil {
			return err
		}
		out["key"] = hex.EncodeToString(key)
		out["catalog"] = true
		return nil
	})
	return out, err
}

func (p *pairing) verify(ctx context.Context, key string) error {
	if !pairDeviceKey.MatchString(key) {
		return pairError{http.StatusUnauthorized, "Aparelho sem autorização."}
	}
	if _, err := os.Stat(p.store); errors.Is(err, os.ErrNotExist) {
		return pairError{http.StatusUnauthorized, "Aparelho sem autorização."}
	}
	db, err := p.db("ro")
	if err != nil {
		return err
	}
	defer db.Close()
	var id string
	err = db.QueryRowContext(ctx, "SELECT id FROM devices WHERE token=?", pairDigest(key)).Scan(&id)
	if errors.Is(err, sql.ErrNoRows) {
		return pairError{http.StatusUnauthorized, "Aparelho revogado ou sem autorização."}
	}
	return err
}

func (p *pairing) media(w http.ResponseWriter, r *http.Request, endpoint string) error {
	if strings.Count(r.URL.RawQuery, "&") >= 24 {
		return pairError{http.StatusBadRequest, "Parâmetros inválidos."}
	}
	args, err := url.ParseQuery(r.URL.RawQuery)
	if err != nil {
		return pairError{http.StatusBadRequest, "Parâmetros inválidos."}
	}
	keys := args["apiKey"]
	owner := false
	switch len(keys) {
	case 0:
		if owner, err = p.verifySuiteMedia(r); err != nil {
			return err
		}
	case 1:
		// Legacy (v1) devices were only ever paired by the owner.
		if err := p.verify(r.Context(), keys[0]); err != nil {
			return err
		}
		owner = true
	default:
		return pairError{http.StatusUnauthorized, "Aparelho sem autorização."}
	}
	fields, allowed := pairedEndpoints[endpoint]
	if !allowed && owner {
		fields, allowed = ownerEndpoints[endpoint]
	}
	if !allowed {
		return pairError{http.StatusForbidden, "Este pareamento permite apenas ler e reproduzir a biblioteca."}
	}
	if p.upstream == "" || p.user == "" || p.pass == "" {
		return pairError{http.StatusServiceUnavailable, "A biblioteca deste servidor está indisponível."}
	}
	salt := secureHex(16)
	// OpenSubsonic token authentication uses MD5(password + salt).
	credentials := md5.Sum([]byte(p.pass + salt))
	query := url.Values{"u": {p.user}, "t": {hex.EncodeToString(credentials[:])}, "s": {salt}, "v": {"1.16.1"}, "c": {"DiscotecaPair"}, "f": {"json"}}
	for _, name := range fields {
		if values := args[name]; len(values) > 0 {
			query[name] = values
		}
	}
	dest := strings.TrimRight(p.upstream, "/") + "/rest/" + endpoint + ".view?" + query.Encode()
	request, err := http.NewRequestWithContext(r.Context(), http.MethodGet, dest, nil)
	if err != nil {
		return pairError{http.StatusBadGateway, "A biblioteca deste servidor está indisponível."}
	}
	if endpoint == "getCoverArt" || endpoint == "stream" || endpoint == "download" {
		rng := r.Header.Get("Range")
		if matches := audioRange.FindStringSubmatch(rng); len(matches) == 3 && (matches[1] != "" || matches[2] != "") {
			request.Header.Set("Range", rng)
		}
	}
	resp, err := p.http.Do(request)
	if err != nil {
		return pairError{http.StatusBadGateway, "A biblioteca deste servidor está indisponível."}
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		status := http.StatusBadGateway
		if resp.StatusCode == http.StatusRequestedRangeNotSatisfiable {
			status = http.StatusRequestedRangeNotSatisfiable
		}
		return pairError{status, "O Navidrome não conseguiu entregar a faixa."}
	}
	for _, name := range []string{"Content-Type", "Content-Length", "Content-Range", "Accept-Ranges"} {
		if value := resp.Header.Get(name); value != "" {
			w.Header().Set(name, value)
		}
	}
	w.Header().Set("Cache-Control", "private, no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Referrer-Policy", "no-referrer")
	w.WriteHeader(resp.StatusCode)
	if r.Method == http.MethodGet {
		_, _ = io.Copy(w, resp.Body)
	}
	return nil
}

func (p *pairing) serve(w http.ResponseWriter, r *http.Request) bool {
	path := r.URL.Path
	if path == "/parear" && r.Method == http.MethodGet {
		w.Header().Set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'")
		w.Header().Set("Referrer-Policy", "no-referrer")
		respond(w, r, http.StatusOK, pairPage, "text/html; charset=utf-8", "no-store", "", false)
		return true
	}
	if !strings.HasPrefix(path, pairRoot) && !strings.HasPrefix(path, pairedMediaRoot) {
		return false
	}
	status := http.StatusOK
	var payload object
	var err error
	switch {
	case len(r.RequestURI) > 8192:
		err = pairError{http.StatusRequestURITooLong, "Endereço muito longo."}
	case path == pairRoot+"health" && r.Method == http.MethodGet:
		payload = object{"version": 1, "instance": p.instance}
	case path == pairRoot+"claims" && r.Method == http.MethodPost:
		contentType, _, _ := mime.ParseMediaType(r.Header.Get("Content-Type"))
		if contentType != "application/json" || r.ContentLength <= 0 || r.ContentLength > 2048 {
			err = pairError{http.StatusBadRequest, "Pedido inválido."}
			break
		}
		raw, readErr := io.ReadAll(http.MaxBytesReader(w, r.Body, 2048))
		body, parseErr := decodeObject(raw)
		if readErr != nil || parseErr != nil {
			err = pairError{http.StatusBadRequest, "Pedido inválido."}
			break
		}
		status = http.StatusCreated
		payload, err = p.claim(r.Context(), body)
	default:
		if parts := pairClaimPath.FindStringSubmatch(path); parts != nil {
			ack := parts[2] != ""
			if (ack && r.Method != http.MethodPost) || (!ack && r.Method != http.MethodGet) {
				err = pairError{http.StatusMethodNotAllowed, "Método inválido."}
			} else {
				payload, err = p.result(r.Context(), parts[1], r.Header.Get("X-Pair-Secret"), ack)
			}
		} else if parts := pairMediaPath.FindStringSubmatch(path); parts != nil && (r.Method == http.MethodGet || r.Method == http.MethodHead) {
			if err = p.media(w, r, parts[1]); err == nil {
				return true
			}
		} else {
			err = pairError{http.StatusNotFound, "Rota de pareamento inexistente."}
		}
	}
	if err != nil {
		var contract pairError
		if !errors.As(err, &contract) {
			contract = pairError{http.StatusServiceUnavailable, "Pareamento indisponível. Tente novamente."}
		}
		status, payload = contract.code, object{"error": contract.message}
	}
	writePairJSON(w, r, status, payload)
	return true
}

func writePairJSON(w http.ResponseWriter, r *http.Request, status int, payload object) {
	raw, _ := json.Marshal(payload)
	respond(w, r, status, raw, "application/json; charset=utf-8", "no-store", "", false)
}

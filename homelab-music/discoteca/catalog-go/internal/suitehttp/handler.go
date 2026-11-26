package server

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	"regexp"
	"strings"
	"time"

	"selfstream.org/vitrola/catalog/internal/discovery"
	pairing "selfstream.org/vitrola/catalog/internal/pairingv2"
)

const maxRequestBodyBytes = 16 * 1024

var (
	claimAckPathRe  = regexp.MustCompile(`^/v1/pair/claim/([0-9a-f]{32})/ack$`)
	claimPollPathRe = regexp.MustCompile(`^/v1/pair/claim/([0-9a-f]{32})$`)
	approvePathRe   = regexp.MustCompile(`^/v1/admin/pair/approve/([0-9a-f]{32})$`)
	denyPathRe      = regexp.MustCompile(`^/v1/admin/pair/deny/([0-9a-f]{32})$`)
	revokePathRe    = regexp.MustCompile(`^/v1/admin/devices/([0-9a-f]{16})$`)
)

// QRConfig optionally enables emitting a Pairing v2 QR URI in POST /v1/admin/pair/secret.
type QRConfig struct {
	Scheme string
	Name   string
	URLs   func() []string
	FP     func() string
}

// Options configures the unified Suite HTTP handler (manifest + health + Pairing v2).
type Options struct {
	Manifest         discovery.ServiceManifest
	Pairing          *pairing.Server
	ServerName       string
	QR               *QRConfig
	DisableHealth    bool
	HealthCheck      func(ctx context.Context) bool
	Now              func() time.Time
	ClaimRateLimiter *pairing.SlidingWindowRateLimiter
	PollRateLimiter  *pairing.SlidingWindowRateLimiter
	IsExtraAdmin     func(r *http.Request) bool
	// Next handles non-suite routes if provided; otherwise 404 is returned.
	Next http.Handler
}

// Handler implements http.Handler serving /.well-known/suite-service.json, healthPath,
// and all Pairing v2 endpoints with the exact same contract as @barreto-suite/kit.
type Handler struct {
	manifest      discovery.ServiceManifest
	manifestBytes []byte
	pairing       *pairing.Server
	serverName    string
	qr            *QRConfig
	serveHealth   bool
	healthCheck   func(ctx context.Context) bool
	claimLimiter  *pairing.SlidingWindowRateLimiter
	pollLimiter   *pairing.SlidingWindowRateLimiter
	isExtraAdmin  func(r *http.Request) bool
	next          http.Handler
}

// NewHandler validates the manifest fail-fast and returns a ready-to-mount Suite HTTP handler.
func NewHandler(opts Options) (*Handler, error) {
	if opts.Pairing == nil {
		return nil, errors.New("pairing server is required")
	}
	res := discovery.ValidateServiceManifest(opts.Manifest)
	if !res.Valid {
		return nil, errors.New("invalid suite service manifest: " + strings.Join(res.Errors, "; "))
	}
	manifestBytes, err := json.Marshal(opts.Manifest)
	if err != nil {
		return nil, err
	}

	nowFn := opts.Now
	if nowFn == nil {
		nowFn = time.Now
	}
	claimLimiter := opts.ClaimRateLimiter
	if claimLimiter == nil {
		claimLimiter = pairing.NewSlidingWindowRateLimiter(pairing.DefaultClaimRateLimit, time.Minute, nowFn)
	}
	pollLimiter := opts.PollRateLimiter
	if pollLimiter == nil {
		pollLimiter = pairing.NewSlidingWindowRateLimiter(pairing.DefaultPollRateLimit, time.Minute, nowFn)
	}

	serverName := strings.TrimSpace(opts.ServerName)
	if serverName == "" {
		serverName = opts.Manifest.DisplayName
	}

	var qrCfg *QRConfig
	if opts.QR != nil {
		cp := *opts.QR
		if cp.Scheme == "" {
			cp.Scheme = strings.TrimSuffix(opts.Manifest.Pairing.Scheme, "://pair")
		}
		if cp.Name == "" {
			cp.Name = serverName
		}
		qrCfg = &cp
	}

	return &Handler{
		manifest:      opts.Manifest,
		manifestBytes: manifestBytes,
		pairing:       opts.Pairing,
		serverName:    serverName,
		qr:            qrCfg,
		serveHealth:   !opts.DisableHealth,
		healthCheck:   opts.HealthCheck,
		claimLimiter:  claimLimiter,
		pollLimiter:   pollLimiter,
		isExtraAdmin:  opts.IsExtraAdmin,
		next:          opts.Next,
	}, nil
}

// ServeHTTP dispatches manifest, health, and Pairing v2 routes.
func (h *Handler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	path := r.URL.Path

	// 1. Discovery manifest
	if r.Method == http.MethodGet && path == discovery.ManifestPath {
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		w.Header().Set("Cache-Control", "no-cache")
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write(h.manifestBytes)
		return
	}

	// 2. Health endpoint
	if h.serveHealth && r.Method == http.MethodGet && path == h.manifest.HealthPath {
		ok := true
		if h.healthCheck != nil {
			ok = h.healthCheck(r.Context())
		}
		status := http.StatusOK
		if !ok {
			status = http.StatusServiceUnavailable
		}
		writeJSON(w, status, map[string]bool{"ok": ok})
		return
	}

	// 3. Pairing v2 routes
	if strings.HasPrefix(path, "/v1/pair") ||
		strings.HasPrefix(path, "/v1/admin/pair") ||
		strings.HasPrefix(path, "/v1/admin/devices") {
		h.servePairing(w, r)
		return
	}

	if h.next != nil {
		h.next.ServeHTTP(w, r)
		return
	}
	http.NotFound(w, r)
}

func (h *Handler) servePairing(w http.ResponseWriter, r *http.Request) {
	path := r.URL.Path
	method := r.Method
	ip := ExtractClientIP(r)

	// POST /v1/pair/claim
	if path == "/v1/pair/claim" && method == http.MethodPost {
		if !h.claimLimiter.Allow(ip) {
			writeError(w, http.StatusTooManyRequests, "rate_limited", "Too many pairing attempts; please wait.")
			return
		}
		var input pairing.ClaimInput
		if err := decodeJSONBody(r, &input); err != nil {
			writePairingErr(w, err)
			return
		}
		res, err := h.pairing.Claim(input)
		if err != nil {
			writePairingErr(w, err)
			return
		}
		writeJSON(w, http.StatusAccepted, res)
		return
	}

	// POST /v1/pair/claim/:id/ack
	if m := claimAckPathRe.FindStringSubmatch(path); m != nil && method == http.MethodPost {
		if !h.pollLimiter.Allow(ip) {
			writeError(w, http.StatusTooManyRequests, "rate_limited", "Too many poll requests; please wait.")
			return
		}
		secret := r.Header.Get("X-Pair-Secret")
		if err := h.pairing.Ack(m[1], secret); err != nil {
			writePairingErr(w, err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
		return
	}

	// GET /v1/pair/claim/:id
	if m := claimPollPathRe.FindStringSubmatch(path); m != nil && method == http.MethodGet {
		if !h.pollLimiter.Allow(ip) {
			writeError(w, http.StatusTooManyRequests, "rate_limited", "Too many poll requests; please wait.")
			return
		}
		res, err := h.pairing.Poll(m[1], r.Header.Get("X-Pair-Secret"))
		if err != nil {
			writePairingErr(w, err)
			return
		}
		writeJSON(w, http.StatusOK, res)
		return
	}

	// GET /v1/pair (Bearer)
	if path == "/v1/pair" && method == http.MethodGet {
		bearer := ExtractBearer(r)
		var dev *pairing.PairedDevice
		if bearer != "" {
			dev = h.pairing.AuthenticateToken(bearer)
		}
		if dev == nil {
			writeError(w, http.StatusUnauthorized, "unauthorized", "Invalid or revoked device token.")
			return
		}
		caps := h.manifest.Capabilities
		if caps == nil {
			caps = make([]string, 0)
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"name":         h.serverName,
			"app":          h.manifest.App,
			"version":      h.manifest.Version,
			"deviceId":     dev.ID,
			"role":         dev.Role,
			"capabilities": caps,
		})
		return
	}

	// Admin routes
	if strings.HasPrefix(path, "/v1/admin/") {
		if !IsAdminRequest(r, h.pairing, h.isExtraAdmin) {
			writeError(w, http.StatusForbidden, "forbidden", "Admin access restricted to localhost or owner.")
			return
		}

		if path == "/v1/admin/pair/secret" && method == http.MethodPost {
			created, err := h.pairing.CreateSecret()
			if err != nil {
				writePairingErr(w, err)
				return
			}
			if h.qr != nil && h.qr.URLs != nil {
				urls := h.qr.URLs()
				if len(urls) > 0 {
					var fp string
					if h.qr.FP != nil {
						fp = h.qr.FP()
					}
					uri, err := pairing.BuildPairingURI(pairing.QRPayload{
						Scheme:  strings.TrimSuffix(h.qr.Scheme, "://pair"),
						Version: 2,
						Name:    h.qr.Name,
						Pair:    created.Secret,
						URLs:    urls,
						FP:      fp,
					})
					if err != nil {
						writePairingErr(w, err)
						return
					}
					created.URI = uri
				}
			}
			writeJSON(w, http.StatusCreated, created)
			return
		}

		if path == "/v1/admin/pair/pending" && method == http.MethodGet {
			writeJSON(w, http.StatusOK, map[string]any{"pending": h.pairing.Pending()})
			return
		}

		if m := approvePathRe.FindStringSubmatch(path); m != nil && method == http.MethodPost {
			var opts pairing.ApproveOptions
			if err := decodeJSONBody(r, &opts); err != nil {
				writePairingErr(w, err)
				return
			}
			dev, err := h.pairing.Approve(m[1], opts)
			if err != nil {
				writePairingErr(w, err)
				return
			}
			writeJSON(w, http.StatusOK, map[string]any{"device": dev})
			return
		}

		if m := denyPathRe.FindStringSubmatch(path); m != nil && method == http.MethodPost {
			if err := h.pairing.Deny(m[1]); err != nil {
				writePairingErr(w, err)
				return
			}
			writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
			return
		}

		if path == "/v1/admin/devices" && method == http.MethodGet {
			writeJSON(w, http.StatusOK, map[string]any{"devices": h.pairing.Devices()})
			return
		}

		if m := revokePathRe.FindStringSubmatch(path); m != nil && method == http.MethodDelete {
			revoked, err := h.pairing.Revoke(m[1])
			if err != nil {
				writePairingErr(w, err)
				return
			}
			status := http.StatusOK
			if !revoked {
				status = http.StatusNotFound
			}
			writeJSON(w, status, map[string]bool{"ok": revoked})
			return
		}
	}

	writeError(w, http.StatusNotFound, "not_found", "Pairing route not found.")
}

func remoteHost(remoteAddr string) string {
	if remoteAddr == "" {
		return ""
	}
	if host, _, err := net.SplitHostPort(remoteAddr); err == nil {
		return host
	}
	return strings.Trim(remoteAddr, "[]")
}

// IsLoopbackAddr reports whether addr (with or without port) refers to loopback.
func IsLoopbackAddr(addr string) bool {
	host := remoteHost(addr)
	return host == "127.0.0.1" || host == "::1" || host == "::ffff:127.0.0.1"
}

// ExtractClientIP extracts the client IP, honoring the last hop of X-Forwarded-For
// when the direct peer is loopback (e.g., behind tailscale serve or Caddy).
func ExtractClientIP(r *http.Request) string {
	remote := remoteHost(r.RemoteAddr)
	if remote == "" {
		remote = "127.0.0.1"
	}
	if xff := strings.TrimSpace(r.Header.Get("X-Forwarded-For")); xff != "" && IsLoopbackAddr(remote) {
		parts := strings.Split(xff, ",")
		for i := len(parts) - 1; i >= 0; i-- {
			if hop := strings.TrimSpace(parts[i]); hop != "" {
				return hop
			}
		}
	}
	return remote
}

// ExtractBearer returns the Bearer token from the Authorization header, or empty string.
func ExtractBearer(r *http.Request) string {
	auth := strings.TrimSpace(r.Header.Get("Authorization"))
	if len(auth) < 7 || !strings.EqualFold(auth[:6], "Bearer") {
		return ""
	}
	rest := auth[6:]
	if len(rest) == 0 || (rest[0] != ' ' && rest[0] != '\t') {
		return ""
	}
	return strings.TrimSpace(rest)
}

// IsAdminRequest returns true when the request comes directly from loopback (without X-Forwarded-For),
// carries a valid owner Bearer token, or satisfies isExtraAdmin.
func IsAdminRequest(r *http.Request, p *pairing.Server, isExtraAdmin func(*http.Request) bool) bool {
	if IsLoopbackAddr(r.RemoteAddr) && strings.TrimSpace(r.Header.Get("X-Forwarded-For")) == "" {
		return true
	}
	if bearer := ExtractBearer(r); bearer != "" && p != nil {
		if dev := p.AuthenticateToken(bearer); dev != nil && dev.Role == pairing.RoleOwner {
			return true
		}
	}
	if isExtraAdmin != nil && isExtraAdmin(r) {
		return true
	}
	return false
}

func decodeJSONBody(r *http.Request, dst any) error {
	if r.Body == nil {
		return nil
	}
	data, err := io.ReadAll(io.LimitReader(r.Body, maxRequestBodyBytes+1))
	if err != nil {
		return &pairing.Error{Code: "invalid_json", Message: "Failed to read request body.", Status: http.StatusBadRequest}
	}
	if len(data) > maxRequestBodyBytes {
		return &pairing.Error{Code: "payload_too_large", Message: "Payload exceeds allowed limit.", Status: http.StatusRequestEntityTooLarge}
	}
	trimmed := bytes.TrimSpace(data)
	if len(trimmed) == 0 {
		return nil
	}
	if trimmed[0] != '{' {
		// Mirror TS behavior: non-object valid JSON becomes empty object; invalid JSON -> 400.
		var check any
		if err := json.Unmarshal(trimmed, &check); err != nil {
			return &pairing.Error{Code: "invalid_json", Message: "Invalid JSON body.", Status: http.StatusBadRequest}
		}
		return nil
	}
	if err := json.Unmarshal(trimmed, dst); err != nil {
		return &pairing.Error{Code: "invalid_json", Message: "Invalid JSON body.", Status: http.StatusBadRequest}
	}
	return nil
}

func writeJSON(w http.ResponseWriter, status int, body any) {
	data, err := json.Marshal(body)
	if err != nil {
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		w.Header().Set("Cache-Control", "no-store")
		w.WriteHeader(http.StatusInternalServerError)
		_, _ = w.Write([]byte(`{"error":"internal_error","message":"failed to encode response"}`))
		return
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_, _ = w.Write(data)
}

func writeError(w http.ResponseWriter, status int, code, message string) {
	writeJSON(w, status, map[string]string{
		"error":   code,
		"message": message,
	})
}

func writePairingErr(w http.ResponseWriter, err error) {
	var pe *pairing.Error
	if errors.As(err, &pe) {
		writeError(w, pe.Status, pe.Code, pe.Message)
		return
	}
	writeError(w, http.StatusInternalServerError, "internal_error", err.Error())
}

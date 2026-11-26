package catalog

import (
	"context"
	"errors"
	"fmt"
	"log"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

func env(key, defaultValue string) string {
	if value, ok := os.LookupEnv(key); ok {
		return value
	}
	return defaultValue
}

func positiveEnvInt(key string, defaultValue, maximum int) (int, error) {
	raw := env(key, strconv.Itoa(defaultValue))
	value, err := strconv.Atoi(raw)
	if err != nil || value < 1 || value > maximum {
		return 0, fmt.Errorf("%s deve ser um inteiro de 1 a %d", key, maximum)
	}
	return value, nil
}

func serviceFromEnv() (*server, string, time.Duration, error) {
	appDir, dataDir, musicDir := env("APP_DIR", "/app"), env("DATA_DIR", "/data"), env("MUSIC_DIR", "/music")
	port, err := positiveEnvInt("DISCOTECA_PORT", 8475, 65535)
	if err != nil {
		return nil, "", 0, err
	}
	seconds, err := positiveEnvInt("SCAN_MAX_AGE_SECONDS", 120, 86400)
	if err != nil {
		return nil, "", 0, err
	}
	cacheMB, err := positiveEnvInt("TRANSCODE_CACHE_MAX_MB", 2048, 1<<26)
	if err != nil {
		return nil, "", 0, err
	}
	user, pass := env("NAVIDROME_ADMIN_USER", "diego"), env("NAVIDROME_ADMIN_PASS", "")
	s := newServer(appDir, dataDir, musicDir, user, pass, strings.EqualFold(env("REQUIRE_AUTH", "false"), "true"))
	s.tracks.navidrome.base = env("NAVIDROME_INTERNAL", "http://navidrome:4533")
	s.tracks.navidrome.public = strings.TrimSpace(env("NAVIDROME_PUBLIC", ""))
	if s.tracks.navidrome.public == "" {
		s.tracks.navidrome.public = "http://127.0.0.1:4533"
	}
	s.lidarr.base = env("LIDARR_INTERNAL", "http://lidarr:8686")
	s.lidarr.key = env("LIDARR_API_KEY", "")
	s.pairing.upstream = env("NAVIDROME_INTERNAL", "")
	s.pairing.user = env("DISCOTECA_PAIR_USER", "")
	if s.pairing.user == "" {
		s.pairing.user = env("NAVIDROME_ADMIN_USER", "")
	}
	s.pairing.pass = env("DISCOTECA_PAIR_PASSWORD", "")
	if s.pairing.pass == "" {
		s.pairing.pass = pass
	}
	s.scan.inboxDir = env("INBOX_DIR", "/inbox")
	s.scan.downloadsDir = env("DOWNLOADS_DIR", "/downloads")
	s.scan.transmissionDir = env("TRANSMISSION_RESUME_DIR", "/transmission-resume")
	s.playback.cacheLimit = int64(cacheMB) << 20
	urls := strings.FieldsFunc(env("DISCOTECA_PAIR_URLS", ""), func(r rune) bool { return r == ',' })
	for i, value := range urls {
		urls[i] = strings.TrimSpace(value)
	}
	if err := s.configureSuite(suitePairingConfig{
		name:       strings.TrimSpace(env("DISCOTECA_SERVER_NAME", "")),
		urls:       urls,
		fp:         strings.TrimSpace(env("DISCOTECA_PAIR_TLS_FP", "")),
		adminToken: strings.TrimSpace(env("DISCOTECA_PAIR_ADMIN_TOKEN", "")),
	}); err != nil {
		return nil, "", 0, err
	}
	return s, net.JoinHostPort(env("DISCOTECA_BIND", "0.0.0.0"), strconv.Itoa(port)), time.Duration(seconds) * time.Second, nil
}

func (s *server) scanLoop(ctx context.Context, delay time.Duration) {
	for {
		s.scan.run(ctx)
		if s.tracks.navidrome.pass != "" {
			_, _ = s.tracks.navidrome.tracks(ctx)
		}
		timer := time.NewTimer(delay)
		select {
		case <-timer.C:
		case <-ctx.Done():
			timer.Stop()
			return
		}
	}
}

// Run serves the catalog using the existing Discoteca environment contract.
func Run(ctx context.Context) error {
	s, addr, interval, err := serviceFromEnv()
	if err != nil {
		return err
	}
	if err = os.MkdirAll(filepath.Join(s.dataDir, "covers"), 0777); err != nil {
		return err
	}
	listener, err := net.Listen("tcp", addr)
	if err != nil {
		return err
	}
	defer listener.Close()
	go s.scanLoop(ctx, interval)
	httpServer := &http.Server{Handler: s, ReadHeaderTimeout: 15 * time.Second, IdleTimeout: 60 * time.Second}
	stop := make(chan struct{})
	shutdown := make(chan error, 1)
	defer close(stop)
	go func() {
		select {
		case <-stop:
		case <-ctx.Done():
			ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
			defer cancel()
			shutdown <- httpServer.Shutdown(ctx)
		}
	}()
	log.Printf("Discoteca do Homelab listening on %s", listener.Addr())
	err = httpServer.Serve(listener)
	if errors.Is(err, http.ErrServerClosed) {
		return <-shutdown
	}
	return err
}

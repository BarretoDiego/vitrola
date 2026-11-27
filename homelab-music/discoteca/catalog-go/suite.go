package catalog

import (
	"crypto/sha256"
	"crypto/subtle"
	"fmt"
	"net/http"
	"net/url"
	"path/filepath"

	"selfstream.org/vitrola/catalog/internal/discovery"
	pairingv2 "selfstream.org/vitrola/catalog/internal/pairingv2"
	suitehttp "selfstream.org/vitrola/catalog/internal/suitehttp"
)

const catalogVersion = "0.1.0"
const libraryReadScope = "library:read"

type suitePairingConfig struct {
	name       string
	urls       []string
	fp         string
	adminToken string
}

func (s *server) configureSuite(config suitePairingConfig) error {
	capabilities := []string{"curated-catalog", "lossless-streaming", "podcasts"}
	if s.pairing.upstream != "" && s.pairing.user != "" && s.pairing.pass != "" {
		capabilities = append(capabilities, "paired-opensubsonic")
	}
	manifest, err := discovery.BuildServiceManifest(discovery.BuildManifestInput{
		App: "vitrola", DisplayName: "Vitrola", Version: catalogVersion, Capabilities: capabilities,
	})
	if err != nil {
		return err
	}
	devices, err := pairingv2.NewServer(pairingv2.ServerOptions{
		DevicesFile: filepath.Join(s.dataDir, "devices.json"),
	})
	if err != nil {
		return fmt.Errorf("load Pairing v2 devices: %w", err)
	}

	options := suitehttp.Options{
		Manifest:      manifest,
		Pairing:       devices,
		ServerName:    config.name,
		DisableHealth: true, // Keep the catalog's existing /healthz response.
		Next:          http.HandlerFunc(s.serveCatalog),
	}
	if config.adminToken != "" {
		if !pairDeviceKey.MatchString(config.adminToken) {
			return fmt.Errorf("DISCOTECA_PAIR_ADMIN_TOKEN precisa ter 64 caracteres hexadecimais minúsculos")
		}
		adminHash := sha256.Sum256([]byte(config.adminToken))
		options.IsExtraAdmin = func(r *http.Request) bool {
			bearer := suitehttp.ExtractBearer(r)
			if !pairDeviceKey.MatchString(bearer) {
				return false
			}
			hash := sha256.Sum256([]byte(bearer))
			return subtle.ConstantTimeCompare(hash[:], adminHash[:]) == 1
		}
	}
	if len(config.urls) > 0 {
		for _, raw := range config.urls {
			origin, parseErr := url.Parse(raw)
			if parseErr != nil || origin.Scheme != "https" || origin.Hostname() == "" || origin.User != nil ||
				(origin.Path != "" && origin.Path != "/") || origin.ForceQuery || origin.RawQuery != "" || origin.Fragment != "" {
				return fmt.Errorf("DISCOTECA_PAIR_URLS precisa conter origens HTTPS sem credenciais, caminhos, parâmetros ou fragmentos")
			}
		}
		name := config.name
		if name == "" {
			name = manifest.DisplayName
		}
		_, err = pairingv2.BuildPairingURI(pairingv2.QRPayload{
			Scheme: "vitrola", Name: name, Pair: pairingv2.TestVector.Secret, URLs: config.urls, FP: config.fp,
		})
		if err != nil {
			return fmt.Errorf("DISCOTECA_PAIR_URLS ou DISCOTECA_PAIR_TLS_FP: %w", err)
		}
		options.QR = &suitehttp.QRConfig{
			Name: name,
			URLs: func() []string { return config.urls },
			FP:   func() string { return config.fp },
		}
	}
	handler, err := suitehttp.NewHandler(options)
	if err != nil {
		return err
	}
	s.suite = handler
	s.pairing.suiteDevices = devices
	return nil
}

// verifySuiteMedia authenticates a Pairing v2 bearer for library access and
// reports whether the device belongs to the owner.
func (p *pairing) verifySuiteMedia(r *http.Request) (owner bool, err error) {
	if p.suiteDevices == nil {
		return false, pairError{http.StatusUnauthorized, "Aparelho sem autorização."}
	}
	device := p.suiteDevices.AuthenticateToken(suitehttp.ExtractBearer(r))
	if device == nil {
		return false, pairError{http.StatusUnauthorized, "Aparelho revogado ou sem autorização."}
	}
	switch device.Role {
	case pairingv2.RoleOwner:
		return true, nil
	case pairingv2.RoleFriend:
		if device.User != nil {
			for _, scope := range device.User.Scopes {
				if scope == libraryReadScope {
					return false, nil
				}
			}
		}
	}
	return false, pairError{http.StatusForbidden, "Aparelho sem permissão para a biblioteca."}
}

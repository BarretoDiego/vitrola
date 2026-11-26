package discovery

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"regexp"
	"strings"
	"unicode/utf8"
)

const (
	// ManifestPath is the canonical discovery endpoint path for every SelfStream Hub service.
	ManifestPath = "/.well-known/suite-service.json"
	// SuiteName is the canonical suite identifier for SelfStream Hub.
	SuiteName = "selfstream"
	// LegacySuiteName is accepted during read/validation for backward compatibility.
	LegacySuiteName = "barreto-suite"
	// SchemaVersion is the current service manifest schema version.
	SchemaVersion = 1
	// DefaultClaimPath is the default Pairing v2 claim path.
	DefaultClaimPath = "/v1/pair/claim"
	// DefaultHealthPath is the default health check path.
	DefaultHealthPath = "/healthz"
	// DefaultLicense is the default open-source SPDX license identifier.
	DefaultLicense = "AGPL-3.0-or-later"
)

// AppIDs lists all canonical SelfStream Hub application IDs.
var AppIDs = []string{
	"almanaque",
	"bau-drive",
	"dita",
	"engine-room",
	"enxame",
	"folio",
	"lobby",
	"lume-books",
	"matine",
	"nota-bene",
	"portal",
	"revela-photos",
	"vitrola",
}

// LegacyAppAliases maps legacy app slugs to their canonical SelfStream Hub IDs.
var LegacyAppAliases = map[string]string{
	"agenda":      "almanaque",
	"arquivoteca": "bau-drive",
	"biblioteca":  "lume-books",
	"caderno":     "nota-bene",
	"cinemateca":  "matine",
	"discoteca":   "vitrola",
	"fototeca":    "revela-photos",
	"hemeroteca":  "folio",
	"homelab":     "engine-room",
	"nucleo":      "lobby",
	"suite-hub":   "lobby",
}

// DefaultSchemes maps each canonical SelfStream Hub app ID to its default Pairing v2 URI scheme.
var DefaultSchemes = map[string]string{
	"almanaque":     "almanaque://pair",
	"bau-drive":     "bau-drive://pair",
	"dita":          "dita://pair",
	"engine-room":   "engine-room://pair",
	"enxame":        "enxame://pair",
	"folio":         "folio://pair",
	"lobby":         "lobby://pair",
	"lume-books":    "lume-books://pair",
	"matine":        "matine://pair",
	"nota-bene":     "nota-bene://pair",
	"portal":        "portal://pair",
	"revela-photos": "revela-photos://pair",
	"vitrola":       "vitrola://pair",
}

// ServiceLinks holds optional public HTTP(S) metadata links for a service manifest.
type ServiceLinks struct {
	Repository    string `json:"repository,omitempty"`
	PrivacyPolicy string `json:"privacyPolicy,omitempty"`
	Web           string `json:"web,omitempty"`
	Docs          string `json:"docs,omitempty"`
}

func (l *ServiceLinks) isEmpty() bool {
	return l == nil || (l.Repository == "" && l.PrivacyPolicy == "" && l.Web == "" && l.Docs == "")
}

// PairingManifestInfo describes the Pairing v2 metadata inside a service manifest.
type PairingManifestInfo struct {
	Version   int    `json:"version"`
	Scheme    string `json:"scheme"`
	ClaimPath string `json:"claimPath"`
}

// ServiceManifest represents the canonical /.well-known/suite-service.json payload.
type ServiceManifest struct {
	Suite            string              `json:"suite"`
	SchemaVersion    int                 `json:"schemaVersion"`
	App              string              `json:"app"`
	DisplayName      string              `json:"displayName"`
	Version          string              `json:"version"`
	Pairing          PairingManifestInfo `json:"pairing"`
	Capabilities     []string            `json:"capabilities"`
	HealthPath       string              `json:"healthPath"`
	License          string              `json:"license"`
	MinClientVersion string              `json:"minClientVersion,omitempty"`
	Links            *ServiceLinks       `json:"links,omitempty"`
}

// BuildManifestInput provides caller inputs for BuildServiceManifest.
type BuildManifestInput struct {
	App              string
	DisplayName      string
	Version          string
	Scheme           string
	ClaimPath        string
	Capabilities     []string
	HealthPath       string
	License          string
	MinClientVersion string
	Links            *ServiceLinks
}

// ValidationResult reports whether a manifest satisfies the SelfStream Hub discovery contract.
type ValidationResult struct {
	Valid  bool
	Errors []string
}

var (
	schemeRe             = regexp.MustCompile(`^[a-z][a-z0-9+.-]*://pair$`)
	capabilityRe         = regexp.MustCompile(`^[a-z0-9][a-z0-9._-]*$`)
	forbiddenSecretKeyRe = regexp.MustCompile(`(?i)(secret|token|password|passwd|apikey|api_key|private_key|cookie)`)
	forbiddenSecretValRe = regexp.MustCompile(`\b(tskey-[a-z0-9-]+|ghp_[a-zA-Z0-9]{20,}|sk-[a-zA-Z0-9]{20,}|Bearer\s+[A-Za-z0-9._-]{16,})\b`)
	acceptedSuiteNames   = map[string]struct{}{
		SuiteName:       {},
		LegacySuiteName: {},
	}
	allowedTopKeys = map[string]struct{}{
		"suite":            {},
		"schemaVersion":    {},
		"app":              {},
		"displayName":      {},
		"version":          {},
		"pairing":          {},
		"capabilities":     {},
		"healthPath":       {},
		"license":          {},
		"minClientVersion": {},
		"links":            {},
	}
	allowedPairingKeys = map[string]struct{}{
		"version":   {},
		"scheme":    {},
		"claimPath": {},
	}
	allowedLinkKeys = map[string]struct{}{
		"repository":    {},
		"privacyPolicy": {},
		"web":           {},
		"docs":          {},
	}
)

// ResolveAppID resolves a canonical or legacy app slug to its canonical SelfStream Hub app ID.
func ResolveAppID(id string) (string, bool) {
	if _, ok := DefaultSchemes[id]; ok {
		return id, true
	}
	if canonical, ok := LegacyAppAliases[id]; ok {
		return canonical, true
	}
	return "", false
}

// IsKnownAppID reports whether app is a canonical or legacy-aliased SelfStream Hub app ID.
func IsKnownAppID(app string) bool {
	_, ok := ResolveAppID(app)
	return ok
}

// BuildServiceManifest constructs and validates a canonical ServiceManifest.
func BuildServiceManifest(input BuildManifestInput) (ServiceManifest, error) {
	canonicalApp, hasCanonical := ResolveAppID(input.App)
	appID := input.App
	if hasCanonical {
		appID = canonicalApp
	}

	scheme := strings.TrimSpace(input.Scheme)
	if scheme == "" {
		if hasCanonical {
			scheme = DefaultSchemes[canonicalApp]
		} else {
			scheme = input.App + "://pair"
		}
	}
	claimPath := strings.TrimSpace(input.ClaimPath)
	if claimPath == "" {
		claimPath = DefaultClaimPath
	}
	healthPath := strings.TrimSpace(input.HealthPath)
	if healthPath == "" {
		healthPath = DefaultHealthPath
	}
	license := strings.TrimSpace(input.License)
	if license == "" {
		license = DefaultLicense
	}

	seenCaps := make(map[string]struct{}, len(input.Capabilities))
	caps := make([]string, 0, len(input.Capabilities))
	for _, raw := range input.Capabilities {
		c := strings.TrimSpace(raw)
		if c == "" {
			continue
		}
		if _, dup := seenCaps[c]; dup {
			continue
		}
		seenCaps[c] = struct{}{}
		caps = append(caps, c)
	}

	var linksCopy *ServiceLinks
	if !input.Links.isEmpty() {
		cp := *input.Links
		linksCopy = &cp
	}

	manifest := ServiceManifest{
		Suite:         SuiteName,
		SchemaVersion: SchemaVersion,
		App:           appID,
		DisplayName:   strings.TrimSpace(input.DisplayName),
		Version:       strings.TrimSpace(input.Version),
		Pairing: PairingManifestInfo{
			Version:   2,
			Scheme:    scheme,
			ClaimPath: claimPath,
		},
		Capabilities:     caps,
		HealthPath:       healthPath,
		License:          license,
		MinClientVersion: strings.TrimSpace(input.MinClientVersion),
		Links:            linksCopy,
	}

	res := ValidateServiceManifest(manifest)
	if !res.Valid {
		return ServiceManifest{}, fmt.Errorf("invalid suite service manifest: %s", strings.Join(res.Errors, "; "))
	}
	return manifest, nil
}

// ValidateServiceManifestJSON validates raw JSON bytes against the discovery manifest contract.
func ValidateServiceManifestJSON(data []byte) ValidationResult {
	var raw any
	if err := json.Unmarshal(data, &raw); err != nil {
		return ValidationResult{Valid: false, Errors: []string{fmt.Sprintf("invalid JSON: %v", err)}}
	}
	return ValidateServiceManifest(raw)
}

// ValidateServiceManifest validates any JSON-compatible Go value (or ServiceManifest struct)
// against the SelfStream Hub discovery contract, including secret-leak scanning.
func ValidateServiceManifest(input any) ValidationResult {
	switch v := input.(type) {
	case ServiceManifest:
		b, err := json.Marshal(v)
		if err != nil {
			return ValidationResult{Valid: false, Errors: []string{err.Error()}}
		}
		return ValidateServiceManifestJSON(b)
	case *ServiceManifest:
		if v == nil {
			return ValidationResult{Valid: false, Errors: []string{"manifest must be a JSON object"}}
		}
		return ValidateServiceManifest(*v)
	}

	obj, ok := input.(map[string]any)
	if !ok || obj == nil {
		return ValidationResult{Valid: false, Errors: []string{"manifest must be a JSON object"}}
	}

	var errs []string
	scanForSecretLeaks(obj, "$", &errs)

	for k := range obj {
		if _, allowed := allowedTopKeys[k]; !allowed {
			errs = append(errs, fmt.Sprintf("unknown field not allowed: %s", k))
		}
	}

	if s, ok := obj["suite"].(string); !ok {
		errs = append(errs, fmt.Sprintf("suite must be %q", SuiteName))
	} else if _, accepted := acceptedSuiteNames[s]; !accepted {
		errs = append(errs, fmt.Sprintf("suite must be %q", SuiteName))
	}
	if !isExactInt(obj["schemaVersion"], SchemaVersion) {
		errs = append(errs, "schemaVersion must be 1")
	}
	if app, ok := obj["app"].(string); !ok || !IsKnownAppID(app) {
		errs = append(errs, fmt.Sprintf("app must be one of: %s", strings.Join(AppIDs, ", ")))
	}
	if dn, ok := obj["displayName"].(string); !ok || strings.TrimSpace(dn) == "" || utf8.RuneCountInString(dn) > 64 {
		errs = append(errs, "displayName must be a non-empty string (max 64 chars)")
	}
	if ver, ok := obj["version"].(string); !ok || strings.TrimSpace(ver) == "" || utf8.RuneCountInString(ver) > 64 {
		errs = append(errs, "version must be a non-empty string (max 64 chars)")
	}

	pairingObj, ok := obj["pairing"].(map[string]any)
	if !ok || pairingObj == nil {
		errs = append(errs, "pairing must be an object")
	} else {
		for k := range pairingObj {
			if _, allowed := allowedPairingKeys[k]; !allowed {
				errs = append(errs, fmt.Sprintf("pairing.%s: unknown field", k))
			}
		}
		if !isExactInt(pairingObj["version"], 2) {
			errs = append(errs, "pairing.version must be 2")
		}
		if sch, ok := pairingObj["scheme"].(string); !ok || !schemeRe.MatchString(sch) {
			errs = append(errs, `pairing.scheme must match "<app>://pair"`)
		}
		if cp, ok := pairingObj["claimPath"].(string); !ok || !strings.HasPrefix(cp, "/") {
			errs = append(errs, `pairing.claimPath must start with "/"`)
		}
	}

	capsRaw, ok := obj["capabilities"].([]any)
	if !ok {
		errs = append(errs, "capabilities must be an array of strings")
	} else {
		for _, item := range capsRaw {
			capStr, ok := item.(string)
			if !ok || !capabilityRe.MatchString(capStr) {
				errs = append(errs, fmt.Sprintf("invalid capability: %v", item))
			}
		}
	}

	if hp, ok := obj["healthPath"].(string); !ok || !strings.HasPrefix(hp, "/") {
		errs = append(errs, `healthPath must start with "/"`)
	}
	if lic, ok := obj["license"].(string); !ok || strings.TrimSpace(lic) == "" {
		errs = append(errs, "license must be a non-empty string")
	}

	if mcv, exists := obj["minClientVersion"]; exists {
		if s, ok := mcv.(string); !ok || strings.TrimSpace(s) == "" {
			errs = append(errs, "minClientVersion must be a non-empty string when present")
		}
	}

	if linksRaw, exists := obj["links"]; exists {
		linksObj, ok := linksRaw.(map[string]any)
		if !ok || linksObj == nil {
			errs = append(errs, "links must be an object")
		} else {
			for k, v := range linksObj {
				if _, allowed := allowedLinkKeys[k]; !allowed {
					errs = append(errs, fmt.Sprintf("links.%s: unsupported key", k))
					continue
				}
				uStr, ok := v.(string)
				if !ok {
					errs = append(errs, fmt.Sprintf("links.%s must be a URL string", k))
					continue
				}
				parsed, err := url.Parse(uStr)
				if err != nil || parsed.Scheme == "" || parsed.Host == "" {
					errs = append(errs, fmt.Sprintf("links.%s is not a valid URL", k))
					continue
				}
				schemeLower := strings.ToLower(parsed.Scheme)
				if schemeLower != "https" && schemeLower != "http" {
					errs = append(errs, fmt.Sprintf("links.%s must use http(s)", k))
				}
			}
		}
	}

	return ValidationResult{
		Valid:  len(errs) == 0,
		Errors: errs,
	}
}

func isExactInt(val any, expected int) bool {
	switch n := val.(type) {
	case int:
		return n == expected
	case int64:
		return n == int64(expected)
	case float64:
		return n == float64(expected)
	case json.Number:
		i, err := n.Int64()
		return err == nil && i == int64(expected)
	default:
		return false
	}
}

func scanForSecretLeaks(value any, path string, errs *[]string) {
	switch v := value.(type) {
	case string:
		if forbiddenSecretValRe.MatchString(v) {
			*errs = append(*errs, fmt.Sprintf("%s: possible secret/token detected in public manifest", path))
		}
	case []any:
		for i, item := range v {
			scanForSecretLeaks(item, fmt.Sprintf("%s[%d]", path, i), errs)
		}
	case map[string]any:
		for k, item := range v {
			if forbiddenSecretKeyRe.MatchString(k) {
				*errs = append(*errs, fmt.Sprintf("%s.%s: sensitive key forbidden in public manifest", path, k))
			}
			scanForSecretLeaks(item, fmt.Sprintf("%s.%s", path, k), errs)
		}
	}
}

// ParseServiceManifest unmarshals and validates a ServiceManifest from JSON bytes.
func ParseServiceManifest(data []byte) (ServiceManifest, error) {
	res := ValidateServiceManifestJSON(data)
	if !res.Valid {
		return ServiceManifest{}, errors.New(strings.Join(res.Errors, "; "))
	}
	var m ServiceManifest
	if err := json.Unmarshal(data, &m); err != nil {
		return ServiceManifest{}, err
	}
	return m, nil
}

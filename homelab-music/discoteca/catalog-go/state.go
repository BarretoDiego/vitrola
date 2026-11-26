package catalog

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

type catalogState struct {
	path string
	mu   sync.Mutex
}

func (s *catalogState) load() object {
	if stored, err := readJSON[object](s.path); err == nil && stored != nil {
		return stored
	}
	return object{"items": object{}, "updatedAt": nil}
}

func stateChild(parent object, key string) object {
	switch value := parent[key].(type) {
	case object:
		return value
	case map[string]any:
		return object(value)
	default:
		child := object{}
		parent[key] = child
		return child
	}
}

func truthy(value any) bool {
	switch value := value.(type) {
	case nil:
		return false
	case bool:
		return value
	case string:
		return value != ""
	case json.Number:
		n, _ := value.Float64()
		return n != 0
	case []any:
		return len(value) > 0
	case map[string]any:
		return len(value) > 0
	default:
		return true
	}
}

func (s *catalogState) update(itemID, albumKey string, patch object) (object, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	document := s.load()
	item := stateChild(stateChild(document, "items"), itemID)
	current := item
	keys := []string{"selected", "status", "notes"}
	if albumKey != "" {
		current = stateChild(stateChild(item, "albums"), albumKey)
		keys = keys[:2]
	}
	for _, key := range keys {
		if value, ok := patch[key]; ok {
			current[key] = value
		}
	}
	now := time.Now().UTC().Format(time.RFC3339)
	current["updatedAt"] = now
	document["updatedAt"] = now
	return current, writeJSON(s.path, document, true)
}

func (s *catalogState) bulk(selected map[string]any) error {
	s.mu.Lock()
	defer s.mu.Unlock()

	document := s.load()
	items := stateChild(document, "items")
	now := time.Now().UTC().Format(time.RFC3339)
	for id, next := range selected {
		item := stateChild(items, id)
		item["selected"] = truthy(next)
		item["updatedAt"] = now
	}
	document["updatedAt"] = now
	return writeJSON(s.path, document, true)
}

func itemText(body object, key string) string {
	value, exists := body[key]
	if !exists {
		return ""
	}
	if value == nil {
		return "None"
	}
	return strings.TrimSpace(fmt.Sprint(value))
}

func (s *catalogState) serve(w http.ResponseWriter, r *http.Request) {
	raw, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 1<<20))
	if err != nil {
		sendJSON(w, r, http.StatusBadRequest, object{"error": "Tamanho da requisição inválido."})
		return
	}
	body, _ := decodeObject(raw)
	reply := object{"ok": true}
	switch r.URL.Path {
	case "/api/item/state":
		id := itemText(body, "id")
		if id == "" {
			sendJSON(w, r, http.StatusBadRequest, object{"error": "id obrigatorio"})
			return
		}
		reply["state"], err = s.update(id, "", body)
	case "/api/album/state":
		id, key := itemText(body, "itemId"), itemText(body, "albumKey")
		if id == "" || key == "" {
			sendJSON(w, r, http.StatusBadRequest, object{"error": "itemId e albumKey obrigatorios"})
			return
		}
		reply["state"], err = s.update(id, key, body)
	case "/api/items/bulk-select":
		switch selected := body["selected"].(type) {
		case map[string]any:
			err = s.bulk(selected)
		default:
			if !truthy(selected) {
				err = s.bulk(nil)
			}
		}
	}
	if err != nil {
		sendJSON(w, r, http.StatusServiceUnavailable, object{"error": "Não foi possível salvar o estado."})
		return
	}
	sendJSON(w, r, http.StatusOK, reply)
}

func newCatalogState(dataDir string) *catalogState {
	return &catalogState{path: filepath.Join(dataDir, "estado.json")}
}

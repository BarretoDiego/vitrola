package catalog

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"os"
	"path/filepath"
)

type object map[string]any

func readJSON[T any](name string) (T, error) {
	var payload T
	file, err := os.Open(name)
	if err != nil {
		return payload, err
	}
	defer file.Close()
	decoder := json.NewDecoder(file)
	decoder.UseNumber()
	if err = decoder.Decode(&payload); err != nil {
		return payload, err
	}
	if decoder.Decode(new(any)) != io.EOF {
		return payload, errors.New("invalid trailing JSON data")
	}
	return payload, nil
}

func writeJSON(name string, value any, indent bool) error {
	parent := filepath.Dir(name)
	if err := os.MkdirAll(parent, 0777); err != nil {
		return err
	}
	file, err := os.CreateTemp(parent, "."+filepath.Base(name)+".*.tmp")
	if err != nil {
		return err
	}
	defer os.Remove(file.Name())
	encoder := json.NewEncoder(file)
	encoder.SetEscapeHTML(false)
	if indent {
		encoder.SetIndent("", "  ")
	}
	encodeErr := encoder.Encode(value)
	closeErr := file.Close()
	if err = errors.Join(encodeErr, closeErr); err != nil {
		return err
	}
	return os.Rename(file.Name(), name)
}

func decodeObject(body []byte) (object, error) {
	var value object
	d := json.NewDecoder(bytes.NewReader(body))
	d.UseNumber()
	if err := d.Decode(&value); err != nil {
		return nil, err
	}
	if value == nil || d.Decode(new(any)) != io.EOF {
		return nil, errors.New("invalid JSON object")
	}
	return value, nil
}

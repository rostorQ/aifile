package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"
)

const maxEditableSize = 2 * 1024 * 1024 // 2MB

type FileHandler struct {
	root string
}

type FileEntry struct {
	Name    string    `json:"name"`
	Path    string    `json:"path"`
	IsDir   bool      `json:"isDir"`
	Size    int64     `json:"size"`
	Mode    string    `json:"mode"`
	ModTime time.Time `json:"modTime"`
}

func NewFileHandler(root string) *FileHandler {
	return &FileHandler{root: filepath.Clean(root)}
}

// resolvePath prevents directory traversal outside the configured root.
func (h *FileHandler) resolvePath(rel string) (string, string, error) {
	cleaned := filepath.Clean("/" + strings.TrimSpace(rel))
	full := filepath.Join(h.root, cleaned)
	absFull, err := filepath.Abs(full)
	if err != nil {
		return "", "", err
	}
	if absFull != h.root && !strings.HasPrefix(absFull, h.root+string(filepath.Separator)) {
		return "", "", errors.New("path escapes root directory")
	}
	relSlash := filepath.ToSlash(cleaned)
	if relSlash == "." {
		relSlash = "/"
	}
	return absFull, relSlash, nil
}

func (h *FileHandler) List(w http.ResponseWriter, r *http.Request) {
	fullPath, relPath, err := h.resolvePath(r.URL.Query().Get("path"))
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}

	entries, err := os.ReadDir(fullPath)
	if err != nil {
		writeError(w, http.StatusNotFound, err.Error())
		return
	}

	result := make([]FileEntry, 0, len(entries))
	for _, e := range entries {
		info, err := e.Info()
		if err != nil {
			continue
		}
		entryPath := relPath
		if !strings.HasSuffix(entryPath, "/") {
			entryPath += "/"
		}
		entryPath += e.Name()

		result = append(result, FileEntry{
			Name:    e.Name(),
			Path:    entryPath,
			IsDir:   e.IsDir(),
			Size:    info.Size(),
			Mode:    info.Mode().String(),
			ModTime: info.ModTime(),
		})
	}

	sort.Slice(result, func(i, j int) bool {
		if result[i].IsDir != result[j].IsDir {
			return result[i].IsDir
		}
		return strings.ToLower(result[i].Name) < strings.ToLower(result[j].Name)
	})

	writeJSON(w, http.StatusOK, map[string]any{
		"path":    relPath,
		"entries": result,
	})
}

func (h *FileHandler) ReadContent(w http.ResponseWriter, r *http.Request) {
	fullPath, relPath, err := h.resolvePath(r.URL.Query().Get("path"))
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}

	info, err := os.Stat(fullPath)
	if err != nil {
		writeError(w, http.StatusNotFound, err.Error())
		return
	}
	if info.IsDir() {
		writeError(w, http.StatusBadRequest, "cannot read directory content")
		return
	}
	if info.Size() > maxEditableSize {
		writeError(w, http.StatusRequestEntityTooLarge, "file exceeds 2MB editor limit; use download instead")
		return
	}

	data, err := os.ReadFile(fullPath)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"path":    relPath,
		"size":    info.Size(),
		"content": string(data),
	})
}

func (h *FileHandler) WriteContent(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Path    string `json:"path"`
		Content string `json:"content"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, maxEditableSize+4096)).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, "invalid json body")
		return
	}

	fullPath, relPath, err := h.resolvePath(body.Path)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}

	if err := os.WriteFile(fullPath, []byte(body.Content), 0644); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"path":  relPath,
		"saved": true,
	})
}

func (h *FileHandler) Download(w http.ResponseWriter, r *http.Request) {
	fullPath, _, err := h.resolvePath(r.URL.Query().Get("path"))
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}

	info, err := os.Stat(fullPath)
	if err != nil || info.IsDir() {
		writeError(w, http.StatusNotFound, "file not found")
		return
	}

	w.Header().Set("Content-Disposition", fmt.Sprintf("attachment; filename=%q", info.Name()))
	http.ServeFile(w, r, fullPath)
}

func (h *FileHandler) Upload(w http.ResponseWriter, r *http.Request) {
	targetDir, _, err := h.resolvePath(r.URL.Query().Get("path"))
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}

	reader, err := r.MultipartReader()
	if err != nil {
		writeError(w, http.StatusBadRequest, "multipart form required")
		return
	}

	uploaded := make([]string, 0)
	for {
		part, err := reader.NextPart()
		if err == io.EOF {
			break
		}
		if err != nil {
			writeError(w, http.StatusInternalServerError, err.Error())
			return
		}
		if part.FileName() == "" {
			_ = part.Close()
			continue
		}

		safeName := filepath.Base(part.FileName())
		destPath := filepath.Join(targetDir, safeName)
		out, err := os.Create(destPath)
		if err != nil {
			_ = part.Close()
			writeError(w, http.StatusInternalServerError, err.Error())
			return
		}

		if _, err := io.Copy(out, part); err != nil {
			_ = out.Close()
			_ = part.Close()
			writeError(w, http.StatusInternalServerError, err.Error())
			return
		}
		_ = out.Close()
		_ = part.Close()
		uploaded = append(uploaded, safeName)
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"uploaded": uploaded,
	})
}

func (h *FileHandler) Mkdir(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Path string `json:"path"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, "invalid json body")
		return
	}
	fullPath, relPath, err := h.resolvePath(body.Path)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if err := os.MkdirAll(fullPath, 0755); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{"path": relPath})
}

func (h *FileHandler) Rename(w http.ResponseWriter, r *http.Request) {
	var body struct {
		From string `json:"from"`
		To   string `json:"to"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, "invalid json body")
		return
	}
	fromFull, _, err := h.resolvePath(body.From)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	toFull, toRel, err := h.resolvePath(body.To)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if fromFull == h.root {
		writeError(w, http.StatusBadRequest, "cannot rename root directory")
		return
	}
	if err := os.Rename(fromFull, toFull); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"path": toRel})
}

func (h *FileHandler) Delete(w http.ResponseWriter, r *http.Request) {
	fullPath, relPath, err := h.resolvePath(r.URL.Query().Get("path"))
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if fullPath == h.root {
		writeError(w, http.StatusBadRequest, "cannot delete root directory")
		return
	}
	if err := os.RemoveAll(fullPath); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"deleted": relPath})
}

package main

import (
	"archive/zip"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"image"
	_ "image/gif"
	"image/jpeg"
	_ "image/png"
	"io"
	"io/fs"
	"mime"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"time"
)

const (
	trashDirName  = ".dockfile-trash"
	trashMetaFile = ".meta.json"
	maxSearchHits = 500
)

type TrashItem struct {
	ID        string    `json:"id"`
	Name      string    `json:"name"`
	OrigPath  string    `json:"origPath"`
	IsDir     bool      `json:"isDir"`
	Size      int64     `json:"size"`
	DeletedAt time.Time `json:"deletedAt"`
}

func (h *FileHandler) trashRoot() string {
	return filepath.Join(h.root, trashDirName)
}

func (h *FileHandler) readTrashMetaLocked() ([]TrashItem, error) {
	metaPath := filepath.Join(h.trashRoot(), trashMetaFile)
	data, err := os.ReadFile(metaPath)
	if os.IsNotExist(err) {
		return []TrashItem{}, nil
	}
	if err != nil {
		return nil, err
	}
	var items []TrashItem
	if err := json.Unmarshal(data, &items); err != nil {
		return []TrashItem{}, nil
	}
	return items, nil
}

func (h *FileHandler) writeTrashMetaLocked(items []TrashItem) error {
	if err := os.MkdirAll(h.trashRoot(), 0755); err != nil {
		return err
	}
	data, err := json.MarshalIndent(items, "", "  ")
	if err != nil {
		return err
	}
	return os.WriteFile(filepath.Join(h.trashRoot(), trashMetaFile), data, 0644)
}

func newTrashID() string {
	b := make([]byte, 8)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}

// Preview serves a file inline (images, PDFs, audio, video) for in-app lightbox preview.
func (h *FileHandler) Preview(w http.ResponseWriter, r *http.Request) {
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
	ctype := mime.TypeByExtension(strings.ToLower(filepath.Ext(info.Name())))
	if ctype == "" {
		ctype = "application/octet-stream"
	}
	w.Header().Set("Content-Type", ctype)
	w.Header().Set("Content-Disposition", fmt.Sprintf("inline; filename=%q", info.Name()))
	w.Header().Set("X-Content-Type-Options", "nosniff")
	http.ServeFile(w, r, fullPath)
}

// Thumb serves a lightweight resized JPEG thumbnail (default max 320px) to save mobile data.
func (h *FileHandler) Thumb(w http.ResponseWriter, r *http.Request) {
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
	// Fallback to inline preview for SVG or very large images (>25MB)
	ext := strings.ToLower(filepath.Ext(info.Name()))
	if ext == ".svg" || info.Size() > 25*1024*1024 {
		h.Preview(w, r)
		return
	}

	maxW := 320
	if wParam := r.URL.Query().Get("w"); wParam != "" {
		if parsed, err := strconv.Atoi(wParam); err == nil && parsed >= 64 && parsed <= 1024 {
			maxW = parsed
		}
	}

	f, err := os.Open(fullPath)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	defer f.Close()

	src, _, err := image.Decode(f)
	if err != nil {
		// Unsupported format (e.g. webp/avif) -> fallback to original preview
		h.Preview(w, r)
		return
	}

	bounds := src.Bounds()
	srcW, srcH := bounds.Dx(), bounds.Dy()
	if srcW <= 0 || srcH <= 0 {
		h.Preview(w, r)
		return
	}

	dstW, dstH := srcW, srcH
	if srcW > maxW {
		dstW = maxW
		dstH = (srcH * maxW) / srcW
		if dstH < 1 {
			dstH = 1
		}
	}

	dst := image.NewRGBA(image.Rect(0, 0, dstW, dstH))
	for y := 0; y < dstH; y++ {
		sy := bounds.Min.Y + (y*srcH)/dstH
		for x := 0; x < dstW; x++ {
			sx := bounds.Min.X + (x*srcW)/dstW
			dst.Set(x, y, src.At(sx, sy))
		}
	}

	w.Header().Set("Content-Type", "image/jpeg")
	w.Header().Set("Cache-Control", "public, max-age=86400")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	_ = jpeg.Encode(w, dst, &jpeg.Options{Quality: 75})
}

// DownloadZip streams one or more files/folders directly as a ZIP archive without buffering to disk.
// Supports both GET (?path=/dir&name=dir.zip) and POST (JSON {paths, name}).
func (h *FileHandler) DownloadZip(w http.ResponseWriter, r *http.Request) {
	var paths []string
	var zipName string

	if r.Method == http.MethodGet {
		if p := strings.TrimSpace(r.URL.Query().Get("path")); p != "" {
			paths = []string{p}
		} else if multi := r.URL.Query()["paths"]; len(multi) > 0 {
			paths = multi
		}
		zipName = strings.TrimSpace(r.URL.Query().Get("name"))
	} else {
		var body struct {
			Paths []string `json:"paths"`
			Name  string   `json:"name"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			writeError(w, http.StatusBadRequest, "invalid json body")
			return
		}
		paths = body.Paths
		zipName = strings.TrimSpace(body.Name)
	}

	if len(paths) == 0 {
		writeError(w, http.StatusBadRequest, "path or paths is required")
		return
	}

	resolved := make([]string, 0, len(paths))
	for _, p := range paths {
		full, _, err := h.resolvePath(p)
		if err != nil || full == h.root {
			writeError(w, http.StatusBadRequest, "invalid path: "+p)
			return
		}
		if _, err := os.Lstat(full); err != nil {
			writeError(w, http.StatusNotFound, "path not found: "+p)
			return
		}
		resolved = append(resolved, full)
	}

	if zipName == "" {
		if len(resolved) == 1 {
			zipName = filepath.Base(resolved[0]) + ".zip"
		} else {
			zipName = fmt.Sprintf("download-%s.zip", time.Now().Format("20060102-150405"))
		}
	}
	if !strings.HasSuffix(strings.ToLower(zipName), ".zip") {
		zipName += ".zip"
	}

	w.Header().Set("Content-Type", "application/zip")
	w.Header().Set("Content-Disposition", fmt.Sprintf("attachment; filename=%q", zipName))
	w.Header().Set("X-Content-Type-Options", "nosniff")

	zw := zip.NewWriter(w)
	defer zw.Close()

	for _, full := range resolved {
		baseParent := filepath.Dir(full)
		_ = filepath.WalkDir(full, func(p string, d fs.DirEntry, walkErr error) error {
			if walkErr != nil {
				return nil
			}
			name := d.Name()
			if strings.HasPrefix(name, tmpFilePrefix) || name == trashDirName {
				if d.IsDir() {
					return filepath.SkipDir
				}
				return nil
			}
			info, err := d.Info()
			if err != nil || info.Mode()&os.ModeSymlink != 0 {
				return nil
			}
			rel, err := filepath.Rel(baseParent, p)
			if err != nil {
				return nil
			}
			zipPath := filepath.ToSlash(rel)
			if d.IsDir() {
				if zipPath != "." {
					_, _ = zw.Create(zipPath + "/")
				}
				return nil
			}
			header, err := zip.FileInfoHeader(info)
			if err != nil {
				return nil
			}
			header.Name = zipPath
			header.Method = zip.Deflate
			writer, err := zw.CreateHeader(header)
			if err != nil {
				return err
			}
			f, err := os.Open(p)
			if err != nil {
				return nil
			}
			_, copyErr := io.Copy(writer, f)
			_ = f.Close()
			return copyErr
		})
	}
}

// Search recursively searches files under a directory with optional extension filter.
func (h *FileHandler) Search(w http.ResponseWriter, r *http.Request) {
	baseFull, _, err := h.resolvePath(r.URL.Query().Get("path"))
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	q := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("q")))
	extFilter := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("ext")))
	if extFilter != "" && !strings.HasPrefix(extFilter, ".") {
		extFilter = "." + extFilter
	}

	results := make([]FileEntry, 0, 64)
	truncated := false

	_ = filepath.WalkDir(baseFull, func(p string, d fs.DirEntry, walkErr error) error {
		if walkErr != nil || p == baseFull {
			return nil
		}
		name := d.Name()
		if strings.HasPrefix(name, tmpFilePrefix) || name == trashDirName || name == ".git" || name == "node_modules" {
			if d.IsDir() {
				return filepath.SkipDir
			}
			return nil
		}
		lowerName := strings.ToLower(name)
		if q != "" && !strings.Contains(lowerName, q) {
			return nil
		}
		if extFilter != "" {
			if d.IsDir() || strings.ToLower(filepath.Ext(name)) != extFilter {
				return nil
			}
		}
		info, err := d.Info()
		if err != nil {
			return nil
		}
		results = append(results, FileEntry{
			Name:    name,
			Path:    h.toRelPath(p),
			IsDir:   d.IsDir(),
			Size:    info.Size(),
			Mode:    info.Mode().String(),
			ModTime: info.ModTime(),
		})
		if len(results) >= maxSearchHits {
			truncated = true
			return fs.SkipAll
		}
		return nil
	})

	sort.Slice(results, func(i, j int) bool {
		if results[i].IsDir != results[j].IsDir {
			return results[i].IsDir
		}
		return strings.ToLower(results[i].Path) < strings.ToLower(results[j].Path)
	})

	writeJSON(w, http.StatusOK, map[string]any{
		"entries":   results,
		"truncated": truncated,
	})
}

// MoveToTrash moves files/folders into .dockfile-trash for safe recovery.
func (h *FileHandler) MoveToTrash(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Paths []string `json:"paths"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || len(body.Paths) == 0 {
		writeError(w, http.StatusBadRequest, "paths array is required")
		return
	}

	h.opMu.Lock()
	defer h.opMu.Unlock()

	if err := os.MkdirAll(h.trashRoot(), 0755); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	meta, err := h.readTrashMetaLocked()
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}

	trashed := make([]TrashItem, 0, len(body.Paths))
	for _, p := range body.Paths {
		full, rel, err := h.resolvePath(p)
		if err != nil || full == h.root || strings.HasPrefix(full, h.trashRoot()) {
			writeError(w, http.StatusBadRequest, "invalid path: "+p)
			return
		}
		info, err := os.Lstat(full)
		if err != nil {
			continue
		}
		id := newTrashID()
		dest := filepath.Join(h.trashRoot(), id)
		if err := os.Rename(full, dest); err != nil {
			writeError(w, http.StatusInternalServerError, err.Error())
			return
		}
		item := TrashItem{
			ID:        id,
			Name:      filepath.Base(full),
			OrigPath:  rel,
			IsDir:     info.IsDir(),
			Size:      info.Size(),
			DeletedAt: time.Now(),
		}
		meta = append(meta, item)
		trashed = append(trashed, item)
	}

	if err := h.writeTrashMetaLocked(meta); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"trashed": trashed})
}

func (h *FileHandler) ListTrash(w http.ResponseWriter, r *http.Request) {
	h.opMu.Lock()
	defer h.opMu.Unlock()

	meta, err := h.readTrashMetaLocked()
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	// Filter out any orphaned metadata whose file no longer exists
	valid := make([]TrashItem, 0, len(meta))
	for _, item := range meta {
		if _, err := os.Lstat(filepath.Join(h.trashRoot(), item.ID)); err == nil {
			valid = append(valid, item)
		}
	}
	sort.Slice(valid, func(i, j int) bool {
		return valid[i].DeletedAt.After(valid[j].DeletedAt)
	})
	writeJSON(w, http.StatusOK, map[string]any{"items": valid})
}

func (h *FileHandler) RestoreTrash(w http.ResponseWriter, r *http.Request) {
	var body struct {
		IDs []string `json:"ids"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || len(body.IDs) == 0 {
		writeError(w, http.StatusBadRequest, "ids array is required")
		return
	}
	idSet := make(map[string]bool, len(body.IDs))
	for _, id := range body.IDs {
		idSet[id] = true
	}

	h.opMu.Lock()
	defer h.opMu.Unlock()

	meta, err := h.readTrashMetaLocked()
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}

	remaining := make([]TrashItem, 0, len(meta))
	restored := make([]string, 0, len(body.IDs))

	for _, item := range meta {
		if !idSet[item.ID] {
			remaining = append(remaining, item)
			continue
		}
		src := filepath.Join(h.trashRoot(), item.ID)
		destFull, _, err := h.resolvePath(item.OrigPath)
		if err != nil {
			remaining = append(remaining, item)
			continue
		}
		_ = os.MkdirAll(filepath.Dir(destFull), 0755)
		finalDest, _, cErr := h.resolveConflictLocked(destFull, "rename")
		if cErr != nil {
			remaining = append(remaining, item)
			continue
		}
		if err := os.Rename(src, finalDest); err != nil {
			remaining = append(remaining, item)
			continue
		}
		restored = append(restored, h.toRelPath(finalDest))
	}

	_ = h.writeTrashMetaLocked(remaining)
	writeJSON(w, http.StatusOK, map[string]any{"restored": restored})
}

func (h *FileHandler) DeleteTrash(w http.ResponseWriter, r *http.Request) {
	all := r.URL.Query().Get("all") == "true"
	id := strings.TrimSpace(r.URL.Query().Get("id"))

	h.opMu.Lock()
	defer h.opMu.Unlock()

	meta, err := h.readTrashMetaLocked()
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}

	if all {
		for _, item := range meta {
			_ = os.RemoveAll(filepath.Join(h.trashRoot(), item.ID))
		}
		_ = h.writeTrashMetaLocked([]TrashItem{})
		writeJSON(w, http.StatusOK, map[string]any{"emptied": true})
		return
	}

	if id == "" {
		writeError(w, http.StatusBadRequest, "id or all=true is required")
		return
	}

	remaining := make([]TrashItem, 0, len(meta))
	for _, item := range meta {
		if item.ID == id {
			_ = os.RemoveAll(filepath.Join(h.trashRoot(), item.ID))
			continue
		}
		remaining = append(remaining, item)
	}
	_ = h.writeTrashMetaLocked(remaining)
	writeJSON(w, http.StatusOK, map[string]any{"deleted": id})
}

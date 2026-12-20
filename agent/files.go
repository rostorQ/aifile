package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"mime"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"syscall"
	"time"
)

const (
	maxEditableSize = 2 * 1024 * 1024 // 2MB
	maxPathLen      = 4096
	maxNameBytes    = 255
	tmpFilePrefix   = ".dockfile-tmp-"
)

type FileHandler struct {
	root     string
	realRoot string
	opMu     sync.Mutex // serializes conflict resolution & atomic rename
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
	cleanRoot := filepath.Clean(root)
	realRoot, err := filepath.EvalSymlinks(cleanRoot)
	if err != nil {
		realRoot = cleanRoot
	}
	return &FileHandler{
		root:     cleanRoot,
		realRoot: filepath.Clean(realRoot),
	}
}

func validateNameSegment(name string) error {
	if name == "" || name == "." || name == ".." {
		return errors.New("invalid file or folder name")
	}
	if len([]byte(name)) > maxNameBytes {
		return fmt.Errorf("name exceeds %d bytes limit", maxNameBytes)
	}
	if strings.HasPrefix(name, tmpFilePrefix) {
		return errors.New("reserved temporary filename prefix")
	}
	for i := 0; i < len(name); i++ {
		c := name[i]
		if c == 0 || c < 0x20 || c == '/' || c == '\\' {
			return errors.New("name contains forbidden control or path separator characters")
		}
	}
	return nil
}

// resolvePath validates path boundaries, prevents Path Traversal, and checks symlink escapes.
func (h *FileHandler) resolvePath(rel string) (string, string, error) {
	if strings.ContainsRune(rel, 0) {
		return "", "", errors.New("path contains null byte")
	}
	if len(rel) > maxPathLen {
		return "", "", errors.New("path exceeds maximum length")
	}

	normalized := strings.ReplaceAll(strings.TrimSpace(rel), "\\", "/")
	cleaned := filepath.Clean("/" + normalized)
	full := filepath.Join(h.root, cleaned)
	absFull, err := filepath.Abs(full)
	if err != nil {
		return "", "", err
	}
	if absFull != h.root && !strings.HasPrefix(absFull, h.root+string(filepath.Separator)) {
		return "", "", errors.New("path escapes root directory")
	}

	// Verify symlink escape on the deepest existing ancestor
	check := absFull
	for {
		if _, err := os.Lstat(check); err == nil {
			realCheck, err := filepath.EvalSymlinks(check)
			if err == nil {
				realCheck = filepath.Clean(realCheck)
				if realCheck != h.realRoot && !strings.HasPrefix(realCheck, h.realRoot+string(filepath.Separator)) {
					return "", "", errors.New("symlink target escapes root directory")
				}
			}
			break
		}
		parent := filepath.Dir(check)
		if parent == check || !strings.HasPrefix(parent, h.root) {
			break
		}
		check = parent
	}

	relSlash := filepath.ToSlash(cleaned)
	if relSlash == "." || relSlash == "" {
		relSlash = "/"
	}
	return absFull, relSlash, nil
}

// resolveConflictLocked determines the final destination path according to conflict policy.
// Caller must hold h.opMu.
func (h *FileHandler) resolveConflictLocked(destFull, policy string) (string, bool, error) {
	if policy == "" {
		policy = "rename"
	}
	_, err := os.Lstat(destFull)
	if os.IsNotExist(err) {
		return destFull, false, nil
	}
	if err != nil {
		return "", false, err
	}

	switch policy {
	case "overwrite":
		return destFull, false, nil
	case "skip":
		return destFull, true, nil
	case "rename":
		dir := filepath.Dir(destFull)
		base := filepath.Base(destFull)
		ext := filepath.Ext(base)
		stem := strings.TrimSuffix(base, ext)
		if stem == "" {
			stem = base
			ext = ""
		}
		for i := 1; i <= 9999; i++ {
			candidate := filepath.Join(dir, fmt.Sprintf("%s (%d)%s", stem, i, ext))
			if _, statErr := os.Lstat(candidate); os.IsNotExist(statErr) {
				return candidate, false, nil
			}
		}
		return "", false, errors.New("too many duplicate files with the same name")
	default:
		return "", false, fmt.Errorf("invalid conflict policy: %s", policy)
	}
}

func (h *FileHandler) toRelPath(absPath string) string {
	rel, err := filepath.Rel(h.root, absPath)
	if err != nil || rel == "." {
		return "/"
	}
	return "/" + filepath.ToSlash(rel)
}

func isNoSpaceErr(err error) bool {
	return errors.Is(err, syscall.ENOSPC)
}

func (h *FileHandler) List(w http.ResponseWriter, r *http.Request) {
	fullPath, relPath, err := h.resolvePath(r.URL.Query().Get("path"))
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}

	entries, err := os.ReadDir(fullPath)
	if err != nil {
		if os.IsPermission(err) {
			writeError(w, http.StatusForbidden, "permission denied: "+err.Error())
			return
		}
		writeError(w, http.StatusNotFound, err.Error())
		return
	}

	result := make([]FileEntry, 0, len(entries))
	for _, e := range entries {
		if strings.HasPrefix(e.Name(), tmpFilePrefix) || e.Name() == trashDirName {
			continue
		}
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
		if isNoSpaceErr(err) {
			writeError(w, http.StatusInsufficientStorage, "no space left on device")
			return
		}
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

	// Explicit MIME type + nosniff prevents mobile browsers from renaming files to .zip
	ctype := mime.TypeByExtension(strings.ToLower(filepath.Ext(info.Name())))
	if ctype == "" {
		ctype = "application/octet-stream"
	}
	encodedName := url.PathEscape(info.Name())
	w.Header().Set("Content-Type", ctype)
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set(
		"Content-Disposition",
		fmt.Sprintf("attachment; filename=%q; filename*=UTF-8''%s", info.Name(), encodedName),
	)
	http.ServeFile(w, r, fullPath)
}

func (h *FileHandler) Upload(w http.ResponseWriter, r *http.Request) {
	targetDir, _, err := h.resolvePath(r.URL.Query().Get("path"))
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	policy := r.URL.Query().Get("conflict")
	if policy == "" {
		policy = "rename"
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
		if err := validateNameSegment(safeName); err != nil {
			_ = part.Close()
			writeError(w, http.StatusBadRequest, err.Error())
			return
		}

		h.opMu.Lock()
		destPath, skipped, cErr := h.resolveConflictLocked(filepath.Join(targetDir, safeName), policy)
		h.opMu.Unlock()
		if cErr != nil {
			_ = part.Close()
			writeError(w, http.StatusInternalServerError, cErr.Error())
			return
		}
		if skipped {
			_ = part.Close()
			continue
		}

		out, err := os.Create(destPath)
		if err != nil {
			_ = part.Close()
			writeError(w, http.StatusInternalServerError, err.Error())
			return
		}

		if _, err := io.Copy(out, part); err != nil {
			_ = out.Close()
			_ = os.Remove(destPath)
			_ = part.Close()
			if isNoSpaceErr(err) {
				writeError(w, http.StatusInsufficientStorage, "no space left on device")
				return
			}
			writeError(w, http.StatusInternalServerError, err.Error())
			return
		}
		_ = out.Close()
		_ = part.Close()
		uploaded = append(uploaded, filepath.Base(destPath))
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
	if err := validateNameSegment(filepath.Base(fullPath)); err != nil {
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
		From     string `json:"from"`
		To       string `json:"to"`
		Conflict string `json:"conflict"`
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
	toFull, _, err := h.resolvePath(body.To)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if fromFull == h.root {
		writeError(w, http.StatusBadRequest, "cannot rename root directory")
		return
	}
	if err := validateNameSegment(filepath.Base(toFull)); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if fromFull == toFull {
		writeJSON(w, http.StatusOK, map[string]any{"path": h.toRelPath(toFull)})
		return
	}

	h.opMu.Lock()
	defer h.opMu.Unlock()

	if _, err := os.Lstat(toFull); err == nil && body.Conflict != "overwrite" {
		writeError(w, http.StatusConflict, "target name already exists")
		return
	}
	if err := os.Rename(fromFull, toFull); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"path": h.toRelPath(toFull)})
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

func (h *FileHandler) DeleteBatch(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Paths []string `json:"paths"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || len(body.Paths) == 0 {
		writeError(w, http.StatusBadRequest, "paths array is required")
		return
	}
	deleted := make([]string, 0, len(body.Paths))
	for _, p := range body.Paths {
		fullPath, relPath, err := h.resolvePath(p)
		if err != nil || fullPath == h.root {
			writeError(w, http.StatusBadRequest, "invalid path: "+p)
			return
		}
		if err := os.RemoveAll(fullPath); err != nil {
			writeError(w, http.StatusInternalServerError, err.Error())
			return
		}
		deleted = append(deleted, relPath)
	}
	writeJSON(w, http.StatusOK, map[string]any{"deleted": deleted})
}

func (h *FileHandler) Copy(w http.ResponseWriter, r *http.Request) {
	h.transferBatch(w, r, false)
}

func (h *FileHandler) Move(w http.ResponseWriter, r *http.Request) {
	h.transferBatch(w, r, true)
}

func (h *FileHandler) transferBatch(w http.ResponseWriter, r *http.Request, move bool) {
	var body struct {
		Sources  []string `json:"sources"`
		DestDir  string   `json:"destDir"`
		Conflict string   `json:"conflict"` // overwrite | skip | rename
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || len(body.Sources) == 0 {
		writeError(w, http.StatusBadRequest, "sources and destDir are required")
		return
	}
	destDirFull, _, err := h.resolvePath(body.DestDir)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	destInfo, err := os.Stat(destDirFull)
	if err != nil || !destInfo.IsDir() {
		writeError(w, http.StatusBadRequest, "destination must be an existing directory")
		return
	}

	policy := body.Conflict
	if policy == "" {
		policy = "rename"
	}

	results := make([]string, 0, len(body.Sources))
	for _, srcRel := range body.Sources {
		srcFull, _, err := h.resolvePath(srcRel)
		if err != nil {
			writeError(w, http.StatusBadRequest, err.Error())
			return
		}
		if srcFull == h.root {
			writeError(w, http.StatusBadRequest, "cannot copy or move root directory")
			return
		}

		targetBase := filepath.Join(destDirFull, filepath.Base(srcFull))
		// Prevent copying/moving a directory into itself or its own descendant
		if targetBase == srcFull && move {
			results = append(results, h.toRelPath(targetBase))
			continue
		}
		if strings.HasPrefix(destDirFull+string(filepath.Separator), srcFull+string(filepath.Separator)) {
			writeError(w, http.StatusBadRequest, "cannot copy or move a folder into itself")
			return
		}

		h.opMu.Lock()
		finalDest, skipped, cErr := h.resolveConflictLocked(targetBase, policy)
		if cErr != nil {
			h.opMu.Unlock()
			writeError(w, http.StatusInternalServerError, cErr.Error())
			return
		}
		if skipped {
			h.opMu.Unlock()
			continue
		}
		if policy == "overwrite" && finalDest != srcFull {
			_ = os.RemoveAll(finalDest)
		}

		if move {
			if err := os.Rename(srcFull, finalDest); err != nil {
				// Cross-device fallback
				if copyErr := copyRecursive(srcFull, finalDest); copyErr != nil {
					h.opMu.Unlock()
					if isNoSpaceErr(copyErr) {
						writeError(w, http.StatusInsufficientStorage, "no space left on device")
						return
					}
					writeError(w, http.StatusInternalServerError, copyErr.Error())
					return
				}
				_ = os.RemoveAll(srcFull)
			}
		} else {
			if err := copyRecursive(srcFull, finalDest); err != nil {
				h.opMu.Unlock()
				if isNoSpaceErr(err) {
					writeError(w, http.StatusInsufficientStorage, "no space left on device")
					return
				}
				writeError(w, http.StatusInternalServerError, err.Error())
				return
			}
		}
		h.opMu.Unlock()
		results = append(results, h.toRelPath(finalDest))
	}

	writeJSON(w, http.StatusOK, map[string]any{"paths": results})
}

func copyRecursive(src, dst string) error {
	info, err := os.Lstat(src)
	if err != nil {
		return err
	}
	if info.Mode()&os.ModeSymlink != 0 {
		return errors.New("copying symlinks is not allowed")
	}
	if info.IsDir() {
		if err := os.MkdirAll(dst, info.Mode().Perm()); err != nil {
			return err
		}
		entries, err := os.ReadDir(src)
		if err != nil {
			return err
		}
		for _, e := range entries {
			if strings.HasPrefix(e.Name(), tmpFilePrefix) {
				continue
			}
			if err := copyRecursive(filepath.Join(src, e.Name()), filepath.Join(dst, e.Name())); err != nil {
				return err
			}
		}
		return nil
	}

	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer in.Close()

	out, err := os.OpenFile(dst, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, info.Mode().Perm())
	if err != nil {
		return err
	}
	if _, err := io.Copy(out, in); err != nil {
		_ = out.Close()
		_ = os.Remove(dst)
		return err
	}
	return out.Close()
}

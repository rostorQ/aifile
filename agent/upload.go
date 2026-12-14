package main

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"
)

const (
	defaultChunkSize = 4 * 1024 * 1024 // 4MB
	maxChunkSize     = 16 * 1024 * 1024
	sessionTTL       = 1 * time.Hour
)

type UploadSession struct {
	ID         string
	TargetFull string // desired final path before conflict resolution
	TempPath   string // hidden temp file in same directory for atomic rename
	TotalSize  int64
	Received   int64
	Conflict   string
	LastActive time.Time
	mu         sync.Mutex
}

type UploadManager struct {
	files    *FileHandler
	mu       sync.Mutex
	sessions map[string]*UploadSession
}

func NewUploadManager(files *FileHandler) *UploadManager {
	m := &UploadManager{
		files:    files,
		sessions: make(map[string]*UploadSession),
	}
	go m.gcLoop()
	return m
}

func (m *UploadManager) gcLoop() {
	ticker := time.NewTicker(10 * time.Minute)
	defer ticker.Stop()
	for range ticker.C {
		now := time.Now()
		m.mu.Lock()
		for id, s := range m.sessions {
			s.mu.Lock()
			expired := now.Sub(s.LastActive) > sessionTTL
			tempPath := s.TempPath
			s.mu.Unlock()
			if expired {
				_ = os.Remove(tempPath)
				delete(m.sessions, id)
			}
		}
		m.mu.Unlock()
	}
}

func newUploadID() string {
	b := make([]byte, 12)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}

func checkDiskSpace(dir string, needed int64) error {
	if needed <= 0 {
		return nil
	}
	var fs syscall.Statfs_t
	if err := syscall.Statfs(dir, &fs); err != nil {
		return nil // fail-open if statfs unavailable
	}
	avail := fs.Bavail * uint64(fs.Bsize)
	if uint64(needed) > avail {
		return syscall.ENOSPC
	}
	return nil
}

// Init creates a resumable chunked upload session.
func (m *UploadManager) Init(w http.ResponseWriter, r *http.Request) {
	var body struct {
		TargetDir    string `json:"targetDir"`
		RelativePath string `json:"relativePath"` // optional nested path for folder drop, e.g. "folder/sub/a.txt"
		FileName     string `json:"fileName"`
		TotalSize    int64  `json:"totalSize"`
		Conflict     string `json:"conflict"` // overwrite | skip | rename
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, "invalid json body")
		return
	}
	if body.TotalSize < 0 {
		writeError(w, http.StatusBadRequest, "invalid totalSize")
		return
	}

	relTarget := strings.TrimSpace(body.RelativePath)
	if relTarget == "" {
		relTarget = strings.TrimSpace(body.FileName)
	}
	if relTarget == "" {
		writeError(w, http.StatusBadRequest, "fileName or relativePath is required")
		return
	}

	// Validate each path segment
	segments := strings.Split(strings.ReplaceAll(relTarget, "\\", "/"), "/")
	cleanSegs := make([]string, 0, len(segments))
	for _, seg := range segments {
		if seg == "" {
			continue
		}
		if err := validateNameSegment(seg); err != nil {
			writeError(w, http.StatusBadRequest, err.Error())
			return
		}
		cleanSegs = append(cleanSegs, seg)
	}
	if len(cleanSegs) == 0 {
		writeError(w, http.StatusBadRequest, "invalid relative path")
		return
	}

	joinedRel := strings.TrimRight(body.TargetDir, "/") + "/" + strings.Join(cleanSegs, "/")
	destFull, _, err := m.files.resolvePath(joinedRel)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}

	parentDir := filepath.Dir(destFull)
	if err := os.MkdirAll(parentDir, 0755); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}

	policy := body.Conflict
	if policy == "" {
		policy = "rename"
	}

	// Pre-check skip conflict before allocating temp file
	if policy == "skip" {
		if _, err := os.Lstat(destFull); err == nil {
			writeJSON(w, http.StatusOK, map[string]any{
				"skipped": true,
				"path":    m.files.toRelPath(destFull),
			})
			return
		}
	}

	// Pre-check disk space
	if err := checkDiskSpace(parentDir, body.TotalSize); err != nil {
		writeError(w, http.StatusInsufficientStorage, "insufficient disk space for upload")
		return
	}

	id := newUploadID()
	tempPath := filepath.Join(parentDir, tmpFilePrefix+id)
	f, err := os.OpenFile(tempPath, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0644)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	_ = f.Close()

	session := &UploadSession{
		ID:         id,
		TargetFull: destFull,
		TempPath:   tempPath,
		TotalSize:  body.TotalSize,
		Received:   0,
		Conflict:   policy,
		LastActive: time.Now(),
	}

	m.mu.Lock()
	m.sessions[id] = session
	m.mu.Unlock()

	writeJSON(w, http.StatusCreated, map[string]any{
		"uploadId":  id,
		"chunkSize": defaultChunkSize,
		"offset":    0,
		"skipped":   false,
	})
}

// Chunk writes a single binary chunk at the requested byte offset.
func (m *UploadManager) Chunk(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	m.mu.Lock()
	session, ok := m.sessions[id]
	m.mu.Unlock()
	if !ok {
		writeError(w, http.StatusNotFound, "upload session not found or expired")
		return
	}

	offset, err := strconv.ParseInt(r.URL.Query().Get("offset"), 10, 64)
	if err != nil || offset < 0 {
		writeError(w, http.StatusBadRequest, "valid offset query parameter is required")
		return
	}

	session.mu.Lock()
	defer session.mu.Unlock()

	f, err := os.OpenFile(session.TempPath, os.O_WRONLY, 0644)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	defer f.Close()

	if _, err := f.Seek(offset, io.SeekStart); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}

	n, err := io.Copy(f, io.LimitReader(r.Body, maxChunkSize))
	if err != nil {
		if isNoSpaceErr(err) {
			writeError(w, http.StatusInsufficientStorage, "no space left on device")
			return
		}
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}

	if offset+n > session.Received {
		session.Received = offset + n
	}
	session.LastActive = time.Now()

	writeJSON(w, http.StatusOK, map[string]any{
		"uploadId": id,
		"received": session.Received,
		"written":  n,
	})
}

// Complete finalizes the upload by atomically moving the temporary file into place.
func (m *UploadManager) Complete(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	m.mu.Lock()
	session, ok := m.sessions[id]
	if ok {
		delete(m.sessions, id)
	}
	m.mu.Unlock()
	if !ok {
		writeError(w, http.StatusNotFound, "upload session not found")
		return
	}

	session.mu.Lock()
	defer session.mu.Unlock()

	info, err := os.Stat(session.TempPath)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "temporary file missing")
		return
	}
	if info.Size() != session.TotalSize {
		_ = os.Remove(session.TempPath)
		writeError(w, http.StatusBadRequest,
			fmt.Sprintf("size mismatch: expected %d bytes, got %d bytes", session.TotalSize, info.Size()))
		return
	}

	m.files.opMu.Lock()
	finalDest, skipped, cErr := m.files.resolveConflictLocked(session.TargetFull, session.Conflict)
	if cErr != nil {
		m.files.opMu.Unlock()
		_ = os.Remove(session.TempPath)
		writeError(w, http.StatusInternalServerError, cErr.Error())
		return
	}
	if skipped {
		m.files.opMu.Unlock()
		_ = os.Remove(session.TempPath)
		writeJSON(w, http.StatusOK, map[string]any{
			"skipped": true,
			"path":    m.files.toRelPath(finalDest),
		})
		return
	}

	if err := os.Rename(session.TempPath, finalDest); err != nil {
		m.files.opMu.Unlock()
		_ = os.Remove(session.TempPath)
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	m.files.opMu.Unlock()

	writeJSON(w, http.StatusOK, map[string]any{
		"completed": true,
		"path":      m.files.toRelPath(finalDest),
		"size":      info.Size(),
	})
}

// Abort cancels an in-progress upload and removes the temporary file immediately.
func (m *UploadManager) Abort(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	m.mu.Lock()
	session, ok := m.sessions[id]
	if ok {
		delete(m.sessions, id)
	}
	m.mu.Unlock()

	if ok {
		session.mu.Lock()
		_ = os.Remove(session.TempPath)
		session.mu.Unlock()
	}

	writeJSON(w, http.StatusOK, map[string]any{"aborted": id})
}

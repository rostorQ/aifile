package main

import (
	"crypto/hmac"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"mime/multipart"
	"net/http"
	"net/url"
	"path/filepath"
	"strings"
	"time"
)

type SharePayload struct {
	NodeID string `json:"nodeId"`
	Path   string `json:"path"`
	Exp    int64  `json:"exp"`
}

type ShareHandler struct {
	store  *NodeStore
	secret []byte
	client *http.Client
}

func NewShareHandler(store *NodeStore, secret []byte) *ShareHandler {
	return &ShareHandler{
		store:  store,
		secret: secret,
		client: &http.Client{},
	}
}

func (s *ShareHandler) sign(payload SharePayload) (string, error) {
	raw, err := json.Marshal(payload)
	if err != nil {
		return "", err
	}
	encoded := base64.RawURLEncoding.EncodeToString(raw)
	mac := hmac.New(sha256.New, s.secret)
	mac.Write([]byte(encoded))
	sig := base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
	return encoded + "." + sig, nil
}

func (s *ShareHandler) verify(token string) (SharePayload, error) {
	parts := strings.Split(token, ".")
	if len(parts) != 2 {
		return SharePayload{}, fmt.Errorf("invalid share token")
	}
	mac := hmac.New(sha256.New, s.secret)
	mac.Write([]byte(parts[0]))
	expectedSig := base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
	if subtle.ConstantTimeCompare([]byte(parts[1]), []byte(expectedSig)) != 1 {
		return SharePayload{}, fmt.Errorf("invalid share signature")
	}
	raw, err := base64.RawURLEncoding.DecodeString(parts[0])
	if err != nil {
		return SharePayload{}, err
	}
	var payload SharePayload
	if err := json.Unmarshal(raw, &payload); err != nil {
		return SharePayload{}, err
	}
	if time.Now().Unix() > payload.Exp {
		return SharePayload{}, fmt.Errorf("share link expired")
	}
	return payload, nil
}

// HandleCreateShare creates a signed, time-limited public download link.
func (s *ShareHandler) HandleCreateShare(w http.ResponseWriter, r *http.Request) {
	var body struct {
		NodeID       string `json:"nodeId"`
		Path         string `json:"path"`
		ExpiresHours int    `json:"expiresHours"` // default 24, max 720 (30d)
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || body.NodeID == "" || body.Path == "" {
		writeError(w, http.StatusBadRequest, "nodeId and path are required")
		return
	}
	if _, ok := s.store.Get(body.NodeID); !ok {
		writeError(w, http.StatusNotFound, "node not found")
		return
	}
	hours := body.ExpiresHours
	if hours <= 0 {
		hours = 24
	}
	if hours > 720 {
		hours = 720
	}

	exp := time.Now().Add(time.Duration(hours) * time.Hour)
	token, err := s.sign(SharePayload{
		NodeID: body.NodeID,
		Path:   body.Path,
		Exp:    exp.Unix(),
	})
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}

	writeJSON(w, http.StatusCreated, map[string]any{
		"token":     token,
		"path":      "/s/" + token,
		"expiresAt": exp.Format(time.RFC3339),
	})
}

// HandlePublicDownload serves a shared file without requiring an admin login session.
func (s *ShareHandler) HandlePublicDownload(w http.ResponseWriter, r *http.Request) {
	token := r.PathValue("token")
	payload, err := s.verify(token)
	if err != nil {
		status := http.StatusForbidden
		if strings.Contains(err.Error(), "expired") {
			status = http.StatusGone
		}
		writeError(w, status, err.Error())
		return
	}

	node, ok := s.store.Get(payload.NodeID)
	if !ok {
		writeError(w, http.StatusNotFound, "source node no longer exists")
		return
	}

	targetURL := fmt.Sprintf("%s/api/files/download?path=%s", node.URL, url.QueryEscape(payload.Path))
	req, err := http.NewRequestWithContext(r.Context(), http.MethodGet, targetURL, nil)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	req.Header.Set("X-Agent-Token", node.Token)

	resp, err := s.client.Do(req)
	if err != nil {
		writeError(w, http.StatusBadGateway, "agent unreachable: "+err.Error())
		return
	}
	defer resp.Body.Close()

	for _, h := range []string{"Content-Type", "Content-Disposition", "Content-Length", "X-Content-Type-Options"} {
		if v := resp.Header.Get(h); v != "" {
			w.Header().Set(h, v)
		}
	}
	w.WriteHeader(resp.StatusCode)
	_, _ = io.Copy(w, resp.Body)
}

// HandleCrossNodeTransfer streams a file directly from sourceNode to targetNode without buffering in memory.
func (s *ShareHandler) HandleCrossNodeTransfer(w http.ResponseWriter, r *http.Request) {
	var body struct {
		SourceNodeID string `json:"sourceNodeId"`
		SourcePath   string `json:"sourcePath"`
		TargetNodeID string `json:"targetNodeId"`
		TargetDir    string `json:"targetDir"`
		Conflict     string `json:"conflict"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, "invalid json body")
		return
	}
	if body.SourceNodeID == "" || body.TargetNodeID == "" || body.SourcePath == "" {
		writeError(w, http.StatusBadRequest, "sourceNodeId, sourcePath, targetNodeId are required")
		return
	}
	srcNode, ok := s.store.Get(body.SourceNodeID)
	if !ok {
		writeError(w, http.StatusNotFound, "source node not found")
		return
	}
	dstNode, ok := s.store.Get(body.TargetNodeID)
	if !ok {
		writeError(w, http.StatusNotFound, "target node not found")
		return
	}
	targetDir := strings.TrimSpace(body.TargetDir)
	if targetDir == "" {
		targetDir = "/"
	}
	conflict := body.Conflict
	if conflict == "" {
		conflict = "rename"
	}

	// 1. Open download stream from source agent
	srcURL := fmt.Sprintf("%s/api/files/download?path=%s", srcNode.URL, url.QueryEscape(body.SourcePath))
	srcReq, err := http.NewRequestWithContext(r.Context(), http.MethodGet, srcURL, nil)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	srcReq.Header.Set("X-Agent-Token", srcNode.Token)

	srcResp, err := s.client.Do(srcReq)
	if err != nil {
		writeError(w, http.StatusBadGateway, "source agent unreachable: "+err.Error())
		return
	}
	defer srcResp.Body.Close()

	if srcResp.StatusCode >= 400 {
		errBody, _ := io.ReadAll(io.LimitReader(srcResp.Body, 4096))
		writeError(w, srcResp.StatusCode, strings.TrimSpace(string(errBody)))
		return
	}

	// 2. Pipe source stream into multipart upload on target agent
	fileName := filepath.Base(body.SourcePath)
	pr, pw := io.Pipe()
	mw := multipart.NewWriter(pw)

	go func() {
		part, err := mw.CreateFormFile("file", fileName)
		if err != nil {
			_ = pw.CloseWithError(err)
			return
		}
		if _, err := io.Copy(part, srcResp.Body); err != nil {
			_ = pw.CloseWithError(err)
			return
		}
		if err := mw.Close(); err != nil {
			_ = pw.CloseWithError(err)
			return
		}
		_ = pw.Close()
	}()

	dstURL := fmt.Sprintf("%s/api/files/upload?path=%s&conflict=%s",
		dstNode.URL, url.QueryEscape(targetDir), url.QueryEscape(conflict))
	dstReq, err := http.NewRequestWithContext(r.Context(), http.MethodPost, dstURL, pr)
	if err != nil {
		_ = pr.Close()
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	dstReq.Header.Set("X-Agent-Token", dstNode.Token)
	dstReq.Header.Set("Content-Type", mw.FormDataContentType())

	dstResp, err := s.client.Do(dstReq)
	if err != nil {
		writeError(w, http.StatusBadGateway, "target agent unreachable: "+err.Error())
		return
	}
	defer dstResp.Body.Close()

	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(dstResp.StatusCode)
	_, _ = io.Copy(w, dstResp.Body)
}

package main

import (
	"bufio"
	"encoding/json"
	"fmt"
	"net/http"
	"os/exec"
	"path/filepath"
	"strings"
)

type ComposeHandler struct {
	files *FileHandler
}

func NewComposeHandler(files *FileHandler) *ComposeHandler {
	return &ComposeHandler{files: files}
}

// Run executes `docker compose` on a compose file inside ROOT_DIR and streams output as NDJSON lines.
func (h *ComposeHandler) Run(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Path   string `json:"path"`
		Action string `json:"action"` // up, down, restart, pull
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, "invalid json body")
		return
	}

	fullPath, _, err := h.files.resolvePath(body.Path)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}

	base := strings.ToLower(filepath.Base(fullPath))
	if !(strings.HasSuffix(base, ".yml") || strings.HasSuffix(base, ".yaml")) {
		writeError(w, http.StatusBadRequest, "compose file must be .yml or .yaml")
		return
	}

	var args []string
	switch body.Action {
	case "up":
		args = []string{"compose", "-f", fullPath, "up", "-d", "--remove-orphans"}
	case "pull-up":
		args = []string{"compose", "-f", fullPath, "up", "-d", "--pull", "always", "--remove-orphans"}
	case "restart":
		args = []string{"compose", "-f", fullPath, "restart"}
	case "down":
		args = []string{"compose", "-f", fullPath, "down"}
	default:
		writeError(w, http.StatusBadRequest, "unsupported compose action: "+body.Action)
		return
	}

	flusher, ok := w.(http.Flusher)
	if !ok {
		writeError(w, http.StatusInternalServerError, "streaming unsupported")
		return
	}

	cmd := exec.CommandContext(r.Context(), "docker", args...)
	cmd.Dir = filepath.Dir(fullPath)

	stdout, err := cmd.StdoutPipe()
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	cmd.Stderr = cmd.Stdout

	if err := cmd.Start(); err != nil {
		writeError(w, http.StatusInternalServerError, "failed to start docker compose: "+err.Error())
		return
	}

	w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	w.Header().Set("Cache-Control", "no-cache")
	w.Header().Set("X-Accel-Buffering", "no")
	w.WriteHeader(http.StatusOK)

	_, _ = fmt.Fprintf(w, "$ docker %s\n", strings.Join(args, " "))
	flusher.Flush()

	scanner := bufio.NewScanner(stdout)
	scanner.Buffer(make([]byte, 64*1024), 1024*1024)
	for scanner.Scan() {
		_, _ = fmt.Fprintln(w, scanner.Text())
		flusher.Flush()
	}

	if err := cmd.Wait(); err != nil {
		_, _ = fmt.Fprintf(w, "\n[ERROR] %v\n", err)
	} else {
		_, _ = fmt.Fprintln(w, "\n[DONE] Compose command completed successfully.")
	}
	flusher.Flush()
}

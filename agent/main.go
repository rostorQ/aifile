package main

import (
	"crypto/subtle"
	"encoding/json"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"strings"
)

type Config struct {
	ListenAddr string
	Token      string
	RootDir    string
	DockerSock string
	NodeName   string
}

func loadConfig() Config {
	rootDir := envOr("ROOT_DIR", "/workspace")
	absRoot, err := filepath.Abs(rootDir)
	if err != nil {
		log.Fatalf("invalid ROOT_DIR: %v", err)
	}
	return Config{
		ListenAddr: envOr("LISTEN_ADDR", ":9090"),
		Token:      os.Getenv("AGENT_TOKEN"),
		RootDir:    absRoot,
		DockerSock: envOr("DOCKER_SOCK", "/var/run/docker.sock"),
		NodeName:   envOr("NODE_NAME", hostnameOr("oci-node")),
	}
}

func envOr(key, fallback string) string {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		return v
	}
	return fallback
}

func hostnameOr(fallback string) string {
	if h, err := os.Hostname(); err == nil && h != "" {
		return h
	}
	return fallback
}

func main() {
	cfg := loadConfig()
	if cfg.Token == "" {
		log.Fatal("AGENT_TOKEN environment variable is required")
	}

	dockerClient := NewDockerClient(cfg.DockerSock)
	fileHandler := NewFileHandler(cfg.RootDir)
	uploadManager := NewUploadManager(fileHandler)
	dockerHandler := NewDockerHandler(dockerClient)
	statsHandler := NewStatsHandler(cfg.RootDir, dockerClient)
	composeHandler := NewComposeHandler(fileHandler)
	opsHandler := NewOpsHandler(cfg.RootDir, cfg.NodeName)

	mux := http.NewServeMux()

	// Health & Info
	mux.HandleFunc("GET /api/health", func(w http.ResponseWriter, r *http.Request) {
		dockerOK := dockerClient.Ping(r.Context()) == nil
		writeJSON(w, http.StatusOK, map[string]any{
			"status":   "ok",
			"nodeName": cfg.NodeName,
			"rootDir":  cfg.RootDir,
			"dockerOk": dockerOK,
		})
	})

	// Host & Container Resource Monitoring
	mux.HandleFunc("GET /api/stats/host", statsHandler.HostStats)
	mux.HandleFunc("GET /api/docker/stats", statsHandler.AllContainerStats)

	// Docker Compose Runner
	mux.HandleFunc("POST /api/compose/run", composeHandler.Run)

	// Safe Non-Destructive Ops Command Runner (for Agy Hub / AI automation)
	mux.HandleFunc("POST /api/ops/exec", opsHandler.Exec)

	// File Browser API
	mux.HandleFunc("GET /api/files", fileHandler.List)
	mux.HandleFunc("GET /api/files/content", fileHandler.ReadContent)
	mux.HandleFunc("PUT /api/files/content", fileHandler.WriteContent)
	mux.HandleFunc("GET /api/files/download", fileHandler.Download)
	mux.HandleFunc("GET /api/files/preview", fileHandler.Preview)
	mux.HandleFunc("GET /api/files/thumb", fileHandler.Thumb)
	mux.HandleFunc("GET /api/files/download-zip", fileHandler.DownloadZip)
	mux.HandleFunc("POST /api/files/download-zip", fileHandler.DownloadZip)
	mux.HandleFunc("GET /api/files/search", fileHandler.Search)
	mux.HandleFunc("POST /api/files/upload", fileHandler.Upload)
	mux.HandleFunc("POST /api/files/mkdir", fileHandler.Mkdir)
	mux.HandleFunc("POST /api/files/rename", fileHandler.Rename)
	mux.HandleFunc("POST /api/files/copy", fileHandler.Copy)
	mux.HandleFunc("POST /api/files/move", fileHandler.Move)
	mux.HandleFunc("POST /api/files/delete", fileHandler.DeleteBatch)
	mux.HandleFunc("DELETE /api/files", fileHandler.Delete)

	// Trash (Safe Delete & Recovery)
	mux.HandleFunc("POST /api/files/trash", fileHandler.MoveToTrash)
	mux.HandleFunc("GET /api/files/trash", fileHandler.ListTrash)
	mux.HandleFunc("POST /api/files/trash/restore", fileHandler.RestoreTrash)
	mux.HandleFunc("DELETE /api/files/trash", fileHandler.DeleteTrash)

	// Resumable Chunked Upload API
	mux.HandleFunc("POST /api/files/uploads/init", uploadManager.Init)
	mux.HandleFunc("PUT /api/files/uploads/{id}/chunk", uploadManager.Chunk)
	mux.HandleFunc("POST /api/files/uploads/{id}/complete", uploadManager.Complete)
	mux.HandleFunc("DELETE /api/files/uploads/{id}", uploadManager.Abort)

	// Docker Management API
	mux.HandleFunc("GET /api/docker/containers", dockerHandler.ListContainers)
	mux.HandleFunc("POST /api/docker/containers/{id}/update", dockerHandler.UpdateContainer)
	mux.HandleFunc("POST /api/docker/containers/{id}/{action}", dockerHandler.ContainerAction)
	mux.HandleFunc("DELETE /api/docker/containers/{id}", dockerHandler.RemoveContainer)
	mux.HandleFunc("GET /api/docker/containers/{id}/logs", dockerHandler.ContainerLogs)
	mux.HandleFunc("GET /api/docker/containers/{id}/exec", dockerHandler.ContainerExec)
	mux.HandleFunc("GET /api/docker/images", dockerHandler.ListImages)
	mux.HandleFunc("DELETE /api/docker/images/{id}", dockerHandler.RemoveImage)

	handler := authMiddleware(cfg.Token, mux)

	log.Printf("DockFile Agent [%s] listening on %s (root=%s, docker=%s)",
		cfg.NodeName, cfg.ListenAddr, cfg.RootDir, cfg.DockerSock)
	if err := http.ListenAndServe(cfg.ListenAddr, handler); err != nil {
		log.Fatalf("server error: %v", err)
	}
}

func authMiddleware(token string, next http.Handler) http.Handler {
	tokenBytes := []byte(token)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		got := r.Header.Get("X-Agent-Token")
		if subtle.ConstantTimeCompare([]byte(got), tokenBytes) != 1 {
			writeError(w, http.StatusUnauthorized, "unauthorized agent token")
			return
		}
		next.ServeHTTP(w, r)
	})
}

func writeJSON(w http.ResponseWriter, status int, data any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(data)
}

func writeError(w http.ResponseWriter, status int, msg string) {
	writeJSON(w, status, map[string]string{"error": msg})
}

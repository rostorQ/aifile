package main

import (
	"bufio"
	"context"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"strings"
	"time"
)

type DockerClient struct {
	socketPath   string
	httpClient   *http.Client
	streamClient *http.Client
}

func NewDockerClient(socketPath string) *DockerClient {
	dialer := &net.Dialer{Timeout: 5 * time.Second}
	transport := &http.Transport{
		DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
			return dialer.DialContext(ctx, "unix", socketPath)
		},
	}
	return &DockerClient{
		socketPath:   socketPath,
		httpClient:   &http.Client{Transport: transport, Timeout: 30 * time.Second},
		streamClient: &http.Client{Transport: transport},
	}
}

func (c *DockerClient) do(ctx context.Context, method, path string) (*http.Response, error) {
	req, err := http.NewRequestWithContext(ctx, method, "http://docker"+path, nil)
	if err != nil {
		return nil, err
	}
	return c.httpClient.Do(req)
}

func (c *DockerClient) Ping(ctx context.Context) error {
	resp, err := c.do(ctx, http.MethodGet, "/_ping")
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("docker ping failed: %d", resp.StatusCode)
	}
	return nil
}

type DockerHandler struct {
	client *DockerClient
}

func NewDockerHandler(client *DockerClient) *DockerHandler {
	return &DockerHandler{client: client}
}

func (h *DockerHandler) ListContainers(w http.ResponseWriter, r *http.Request) {
	resp, err := h.client.do(r.Context(), http.MethodGet, "/containers/json?all=true")
	if err != nil {
		writeError(w, http.StatusBadGateway, "docker daemon unreachable: "+err.Error())
		return
	}
	defer resp.Body.Close()

	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(resp.StatusCode)
	_, _ = io.Copy(w, resp.Body)
}

func (h *DockerHandler) ContainerAction(w http.ResponseWriter, r *http.Request) {
	id := url.PathEscape(r.PathValue("id"))
	action := r.PathValue("action")

	switch action {
	case "start", "stop", "restart", "pause", "unpause":
	default:
		writeError(w, http.StatusBadRequest, "unsupported action: "+action)
		return
	}

	resp, err := h.client.do(r.Context(), http.MethodPost, fmt.Sprintf("/containers/%s/%s", id, action))
	if err != nil {
		writeError(w, http.StatusBadGateway, err.Error())
		return
	}
	defer resp.Body.Close()

	if resp.StatusCode >= 400 {
		body, _ := io.ReadAll(io.LimitReader(resp.Body, 4096))
		writeError(w, resp.StatusCode, strings.TrimSpace(string(body)))
		return
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"id":     r.PathValue("id"),
		"action": action,
		"ok":     true,
	})
}

func (h *DockerHandler) RemoveContainer(w http.ResponseWriter, r *http.Request) {
	id := url.PathEscape(r.PathValue("id"))
	force := r.URL.Query().Get("force")
	q := ""
	if force == "true" || force == "1" {
		q = "?force=true"
	}

	resp, err := h.client.do(r.Context(), http.MethodDelete, fmt.Sprintf("/containers/%s%s", id, q))
	if err != nil {
		writeError(w, http.StatusBadGateway, err.Error())
		return
	}
	defer resp.Body.Close()

	if resp.StatusCode >= 400 {
		body, _ := io.ReadAll(io.LimitReader(resp.Body, 4096))
		writeError(w, resp.StatusCode, strings.TrimSpace(string(body)))
		return
	}

	writeJSON(w, http.StatusOK, map[string]any{"deleted": r.PathValue("id")})
}

// ContainerLogs streams container logs over Server-Sent Events (SSE) or returns tail snapshot.
func (h *DockerHandler) ContainerLogs(w http.ResponseWriter, r *http.Request) {
	id := url.PathEscape(r.PathValue("id"))
	tail := r.URL.Query().Get("tail")
	if tail == "" {
		tail = "200"
	}
	follow := r.URL.Query().Get("follow") == "true"

	dockerURL := fmt.Sprintf("http://docker/containers/%s/logs?stdout=true&stderr=true&timestamps=true&tail=%s&follow=%t",
		id, url.QueryEscape(tail), follow)

	req, err := http.NewRequestWithContext(r.Context(), http.MethodGet, dockerURL, nil)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}

	resp, err := h.client.streamClient.Do(req)
	if err != nil {
		writeError(w, http.StatusBadGateway, err.Error())
		return
	}
	defer resp.Body.Close()

	if resp.StatusCode >= 400 {
		body, _ := io.ReadAll(io.LimitReader(resp.Body, 4096))
		writeError(w, resp.StatusCode, strings.TrimSpace(string(body)))
		return
	}

	// Check if container uses multiplexed stream (non-TTY) vs raw stream
	isMultiplexed := strings.Contains(resp.Header.Get("Content-Type"), "multiplexed-stream")

	if !follow {
		lines := readDockerLogLines(resp.Body, isMultiplexed)
		writeJSON(w, http.StatusOK, map[string]any{"lines": lines})
		return
	}

	// SSE streaming mode
	flusher, ok := w.(http.Flusher)
	if !ok {
		writeError(w, http.StatusInternalServerError, "streaming unsupported")
		return
	}

	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-cache")
	w.Header().Set("Connection", "keep-alive")
	w.Header().Set("X-Accel-Buffering", "no")
	w.WriteHeader(http.StatusOK)
	flusher.Flush()

	sendLine := func(line string) {
		payload, _ := json.Marshal(line)
		_, _ = fmt.Fprintf(w, "data: %s\n\n", payload)
		flusher.Flush()
	}

	if isMultiplexed {
		header := make([]byte, 8)
		for {
			if _, err := io.ReadFull(resp.Body, header); err != nil {
				return
			}
			size := binary.BigEndian.Uint32(header[4:8])
			if size == 0 {
				continue
			}
			buf := make([]byte, size)
			if _, err := io.ReadFull(resp.Body, buf); err != nil {
				return
			}
			for _, l := range strings.Split(strings.TrimRight(string(buf), "\n"), "\n") {
				sendLine(l)
			}
		}
	} else {
		scanner := bufio.NewScanner(resp.Body)
		scanner.Buffer(make([]byte, 64*1024), 1024*1024)
		for scanner.Scan() {
			sendLine(scanner.Text())
		}
	}
}

func readDockerLogLines(r io.Reader, isMultiplexed bool) []string {
	lines := make([]string, 0)
	if isMultiplexed {
		header := make([]byte, 8)
		for {
			if _, err := io.ReadFull(r, header); err != nil {
				break
			}
			size := binary.BigEndian.Uint32(header[4:8])
			if size == 0 {
				continue
			}
			buf := make([]byte, size)
			if _, err := io.ReadFull(r, buf); err != nil {
				break
			}
			for _, l := range strings.Split(strings.TrimRight(string(buf), "\n"), "\n") {
				lines = append(lines, l)
			}
		}
		return lines
	}

	scanner := bufio.NewScanner(r)
	scanner.Buffer(make([]byte, 64*1024), 1024*1024)
	for scanner.Scan() {
		lines = append(lines, scanner.Text())
	}
	return lines
}

func (h *DockerHandler) ListImages(w http.ResponseWriter, r *http.Request) {
	resp, err := h.client.do(r.Context(), http.MethodGet, "/images/json")
	if err != nil {
		writeError(w, http.StatusBadGateway, err.Error())
		return
	}
	defer resp.Body.Close()

	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(resp.StatusCode)
	_, _ = io.Copy(w, resp.Body)
}

func (h *DockerHandler) RemoveImage(w http.ResponseWriter, r *http.Request) {
	id := url.PathEscape(r.PathValue("id"))
	force := r.URL.Query().Get("force")
	q := ""
	if force == "true" || force == "1" {
		q = "?force=true"
	}

	resp, err := h.client.do(r.Context(), http.MethodDelete, fmt.Sprintf("/images/%s%s", id, q))
	if err != nil {
		writeError(w, http.StatusBadGateway, err.Error())
		return
	}
	defer resp.Body.Close()

	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(resp.StatusCode)
	_, _ = io.Copy(w, resp.Body)
}

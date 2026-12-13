package main

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"sync"
	"time"

	"github.com/gorilla/websocket"
)

var wsUpgrader = websocket.Upgrader{
	CheckOrigin: func(r *http.Request) bool { return true },
}

type wsControlMsg struct {
	Type string `json:"type"`
	Cols int    `json:"cols"`
	Rows int    `json:"rows"`
}

// ContainerExec upgrades to WebSocket and attaches an interactive TTY shell to the container.
func (h *DockerHandler) ContainerExec(w http.ResponseWriter, r *http.Request) {
	containerID := url.PathEscape(r.PathValue("id"))
	shell := r.URL.Query().Get("shell")
	if shell == "" {
		shell = "/bin/sh"
	}

	// 1. Create Docker exec instance
	execID, err := h.createExec(r.Context(), containerID, shell)
	if err != nil {
		writeError(w, http.StatusBadGateway, "failed to create exec: "+err.Error())
		return
	}

	// 2. Upgrade client connection to WebSocket
	wsConn, err := wsUpgrader.Upgrade(w, r, nil)
	if err != nil {
		return
	}
	defer wsConn.Close()

	// 3. Dial raw Unix socket & hijack /exec/{id}/start
	unixConn, br, err := h.startExecHijack(execID)
	if err != nil {
		_ = wsConn.WriteMessage(websocket.TextMessage, []byte("\r\n[Error attaching exec: "+err.Error()+"]\r\n"))
		return
	}
	defer unixConn.Close()

	var once sync.Once
	closeAll := func() {
		once.Do(func() {
			_ = unixConn.Close()
			_ = wsConn.Close()
		})
	}

	// Docker stdout -> WebSocket
	go func() {
		defer closeAll()
		buf := make([]byte, 4096)
		for {
			n, err := br.Read(buf)
			if n > 0 {
				if writeErr := wsConn.WriteMessage(websocket.BinaryMessage, buf[:n]); writeErr != nil {
					return
				}
			}
			if err != nil {
				return
			}
		}
	}()

	// WebSocket -> Docker stdin (or resize control)
	for {
		msgType, data, err := wsConn.ReadMessage()
		if err != nil {
			closeAll()
			return
		}
		if msgType == websocket.TextMessage && len(data) > 0 && data[0] == '{' {
			var ctrl wsControlMsg
			if json.Unmarshal(data, &ctrl) == nil && ctrl.Type == "resize" && ctrl.Cols > 0 && ctrl.Rows > 0 {
				go h.resizeExec(execID, ctrl.Rows, ctrl.Cols)
				continue
			}
		}
		if _, err := unixConn.Write(data); err != nil {
			closeAll()
			return
		}
	}
}

func (h *DockerHandler) createExec(ctx context.Context, containerID, shell string) (string, error) {
	payload, _ := json.Marshal(map[string]any{
		"AttachStdin":  true,
		"AttachStdout": true,
		"AttachStderr": true,
		"Tty":          true,
		"Cmd":          []string{shell},
	})

	req, err := http.NewRequestWithContext(
		ctx,
		http.MethodPost,
		fmt.Sprintf("http://docker/containers/%s/exec", containerID),
		bytes.NewReader(payload),
	)
	if err != nil {
		return "", err
	}
	req.Header.Set("Content-Type", "application/json")

	resp, err := h.client.httpClient.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()

	if resp.StatusCode >= 400 {
		b, _ := io.ReadAll(io.LimitReader(resp.Body, 4096))
		return "", fmt.Errorf("docker %d: %s", resp.StatusCode, string(b))
	}

	var out struct {
		ID string `json:"Id"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&out); err != nil {
		return "", err
	}
	return out.ID, nil
}

func (h *DockerHandler) startExecHijack(execID string) (net.Conn, *bufio.Reader, error) {
	conn, err := net.DialTimeout("unix", h.client.socketPath, 5*time.Second)
	if err != nil {
		return nil, nil, err
	}

	body := `{"Detach":false,"Tty":true}`
	reqStr := fmt.Sprintf(
		"POST /exec/%s/start HTTP/1.1\r\nHost: docker\r\nContent-Type: application/json\r\nConnection: Upgrade\r\nUpgrade: tcp\r\nContent-Length: %d\r\n\r\n%s",
		url.PathEscape(execID), len(body), body,
	)
	if _, err := conn.Write([]byte(reqStr)); err != nil {
		_ = conn.Close()
		return nil, nil, err
	}

	br := bufio.NewReader(conn)
	resp, err := http.ReadResponse(br, nil)
	if err != nil {
		_ = conn.Close()
		return nil, nil, err
	}
	if resp.StatusCode != http.StatusSwitchingProtocols && resp.StatusCode != http.StatusOK {
		_ = conn.Close()
		return nil, nil, fmt.Errorf("unexpected status: %s", resp.Status)
	}
	return conn, br, nil
}

func (h *DockerHandler) resizeExec(execID string, rows, cols int) {
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	resp, err := h.client.do(
		ctx,
		http.MethodPost,
		fmt.Sprintf("/exec/%s/resize?h=%d&w=%d", url.PathEscape(execID), rows, cols),
	)
	if err == nil {
		_ = resp.Body.Close()
	}
}

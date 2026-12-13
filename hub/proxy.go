package main

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httputil"
	"net/url"
	"strings"
	"sync"
	"time"
)

type AgentProxy struct {
	store       *NodeStore
	healthHTTP  *http.Client
}

type NodeStatus struct {
	ID       string `json:"id"`
	Name     string `json:"name"`
	URL      string `json:"url"`
	Online   bool   `json:"online"`
	DockerOK bool   `json:"dockerOk"`
	RootDir  string `json:"rootDir,omitempty"`
}

func NewAgentProxy(store *NodeStore) *AgentProxy {
	return &AgentProxy{
		store:      store,
		healthHTTP: &http.Client{Timeout: 2500 * time.Millisecond},
	}
}

func (p *AgentProxy) checkHealth(ctx context.Context, n Node) NodeStatus {
	st := NodeStatus{
		ID:   n.ID,
		Name: n.Name,
		URL:  n.URL,
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, n.URL+"/api/health", nil)
	if err != nil {
		return st
	}
	req.Header.Set("X-Agent-Token", n.Token)

	resp, err := p.healthHTTP.Do(req)
	if err != nil {
		return st
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		return st
	}

	var payload struct {
		DockerOK bool   `json:"dockerOk"`
		RootDir  string `json:"rootDir"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&payload); err == nil {
		st.Online = true
		st.DockerOK = payload.DockerOK
		st.RootDir = payload.RootDir
	}
	return st
}

func (p *AgentProxy) HandleListNodes(w http.ResponseWriter, r *http.Request) {
	nodes := p.store.List()
	results := make([]NodeStatus, len(nodes))

	var wg sync.WaitGroup
	for i, n := range nodes {
		wg.Add(1)
		go func(idx int, node Node) {
			defer wg.Done()
			results[idx] = p.checkHealth(r.Context(), node)
		}(i, n)
	}
	wg.Wait()

	writeJSON(w, http.StatusOK, map[string]any{"nodes": results})
}

func (p *AgentProxy) HandleAddNode(w http.ResponseWriter, r *http.Request) {
	var body Node
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, "invalid json body")
		return
	}
	if _, err := url.ParseRequestURI(body.URL); err != nil {
		writeError(w, http.StatusBadRequest, "invalid agent url")
		return
	}

	added, err := p.store.Add(body)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	status := p.checkHealth(r.Context(), added)
	writeJSON(w, http.StatusCreated, status)
}

func (p *AgentProxy) HandleDeleteNode(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	if !p.store.Delete(id) {
		writeError(w, http.StatusNotFound, "node not found")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"deleted": id})
}

// HandleProxy forwards /api/nodes/{id}/proxy/{rest...} to {node.URL}/api/{rest...}
// with streaming support (file uploads/downloads and SSE docker logs).
func (p *AgentProxy) HandleProxy(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	node, ok := p.store.Get(id)
	if !ok {
		writeError(w, http.StatusNotFound, "node not found")
		return
	}

	target, err := url.Parse(node.URL)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "invalid stored node url")
		return
	}

	prefix := "/api/nodes/" + id + "/proxy"
	rest := strings.TrimPrefix(r.URL.Path, prefix)
	if !strings.HasPrefix(rest, "/") {
		rest = "/" + rest
	}

	rp := &httputil.ReverseProxy{
		FlushInterval: -1, // Immediate flush for SSE log streaming
		Director: func(req *http.Request) {
			req.URL.Scheme = target.Scheme
			req.URL.Host = target.Host
			req.Host = target.Host
			req.URL.Path = "/api" + rest
			req.URL.RawPath = ""
			req.Header.Set("X-Agent-Token", node.Token)
			req.Header.Del("Cookie")
		},
		ErrorHandler: func(rw http.ResponseWriter, _ *http.Request, proxyErr error) {
			writeError(rw, http.StatusBadGateway, "agent unreachable: "+proxyErr.Error())
		},
	}

	rp.ServeHTTP(w, r)
}

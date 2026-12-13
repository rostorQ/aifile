package main

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"sync"
)

type Node struct {
	ID    string `json:"id"`
	Name  string `json:"name"`
	URL   string `json:"url"`
	Token string `json:"token,omitempty"`
}

type NodeStore struct {
	mu       sync.RWMutex
	filePath string
	nodes    []Node
}

func NewNodeStore(filePath string) (*NodeStore, error) {
	if err := os.MkdirAll(filepath.Dir(filePath), 0755); err != nil {
		return nil, err
	}
	s := &NodeStore{
		filePath: filePath,
		nodes:    make([]Node, 0),
	}
	if data, err := os.ReadFile(filePath); err == nil && len(data) > 0 {
		if err := json.Unmarshal(data, &s.nodes); err != nil {
			return nil, err
		}
	}
	return s, nil
}

func (s *NodeStore) saveLocked() error {
	data, err := json.MarshalIndent(s.nodes, "", "  ")
	if err != nil {
		return err
	}
	return os.WriteFile(s.filePath, data, 0600)
}

func (s *NodeStore) List() []Node {
	s.mu.RLock()
	defer s.mu.RUnlock()
	out := make([]Node, len(s.nodes))
	copy(out, s.nodes)
	return out
}

func (s *NodeStore) Get(id string) (Node, bool) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	for _, n := range s.nodes {
		if n.ID == id {
			return n, true
		}
	}
	return Node{}, false
}

func (s *NodeStore) Add(n Node) (Node, error) {
	n.Name = strings.TrimSpace(n.Name)
	n.URL = strings.TrimRight(strings.TrimSpace(n.URL), "/")
	n.Token = strings.TrimSpace(n.Token)
	if n.Name == "" || n.URL == "" || n.Token == "" {
		return Node{}, errors.New("name, url, and token are required")
	}

	if n.ID == "" {
		buf := make([]byte, 6)
		_, _ = rand.Read(buf)
		n.ID = hex.EncodeToString(buf)
	}

	s.mu.Lock()
	defer s.mu.Unlock()
	s.nodes = append(s.nodes, n)
	if err := s.saveLocked(); err != nil {
		return Node{}, err
	}
	return n, nil
}

func (s *NodeStore) Delete(id string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	for i, n := range s.nodes {
		if n.ID == id {
			s.nodes = append(s.nodes[:i], s.nodes[i+1:]...)
			_ = s.saveLocked()
			return true
		}
	}
	return false
}

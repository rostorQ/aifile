package main

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

type HubConfig struct {
	ListenAddr    string
	AdminPassword string
	SessionSecret []byte
	DataDir       string
	StaticDir     string
	CookieSecure  bool
}

func loadHubConfig() HubConfig {
	pw := os.Getenv("ADMIN_PASSWORD")
	if pw == "" {
		log.Fatal("ADMIN_PASSWORD environment variable is required")
	}

	secret := os.Getenv("SESSION_SECRET")
	if secret == "" {
		buf := make([]byte, 32)
		_, _ = rand.Read(buf)
		secret = hex.EncodeToString(buf)
		log.Println("WARN: SESSION_SECRET not set; generated ephemeral secret (sessions reset on restart)")
	}

	return HubConfig{
		ListenAddr:    envOr("LISTEN_ADDR", ":8080"),
		AdminPassword: pw,
		SessionSecret: []byte(secret),
		DataDir:       envOr("DATA_DIR", "/data"),
		StaticDir:     envOr("STATIC_DIR", "/app/static"),
		CookieSecure:  os.Getenv("COOKIE_SECURE") == "true",
	}
}

func envOr(key, fallback string) string {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		return v
	}
	return fallback
}

func main() {
	cfg := loadHubConfig()

	store, err := NewNodeStore(filepath.Join(cfg.DataDir, "nodes.json"))
	if err != nil {
		log.Fatalf("failed to initialize node store: %v", err)
	}

	// Optional bootstrap from env: LOCAL_AGENT_URL + LOCAL_AGENT_TOKEN
	if localURL := strings.TrimSpace(os.Getenv("LOCAL_AGENT_URL")); localURL != "" {
		if len(store.List()) == 0 {
			_, _ = store.Add(Node{
				Name:  envOr("LOCAL_AGENT_NAME", "OCI-Main"),
				URL:   localURL,
				Token: os.Getenv("LOCAL_AGENT_TOKEN"),
			})
		}
	}

	auth := NewAuthManager(cfg.AdminPassword, cfg.SessionSecret, cfg.CookieSecure)
	proxy := NewAgentProxy(store)
	share := NewShareHandler(store, cfg.SessionSecret)

	mux := http.NewServeMux()

	// Auth endpoints
	mux.HandleFunc("POST /api/auth/login", auth.HandleLogin)
	mux.HandleFunc("POST /api/auth/logout", auth.HandleLogout)
	mux.HandleFunc("GET /api/auth/me", auth.HandleMe)

	// Public signed share download (no login required, HMAC + expiry verified)
	mux.HandleFunc("GET /s/{token}", share.HandlePublicDownload)

	// Protected API
	apiMux := http.NewServeMux()
	apiMux.HandleFunc("GET /api/nodes", proxy.HandleListNodes)
	apiMux.HandleFunc("POST /api/nodes", proxy.HandleAddNode)
	apiMux.HandleFunc("POST /api/nodes/transfer", share.HandleCrossNodeTransfer)
	apiMux.HandleFunc("DELETE /api/nodes/{id}", proxy.HandleDeleteNode)
	apiMux.HandleFunc("/api/nodes/{id}/proxy/", proxy.HandleProxy)
	apiMux.HandleFunc("POST /api/share", share.HandleCreateShare)

	mux.Handle("/api/nodes", auth.RequireAuth(apiMux))
	mux.Handle("/api/nodes/", auth.RequireAuth(apiMux))
	mux.Handle("/api/share", auth.RequireAuth(apiMux))

	// Static React SPA
	mux.Handle("/", spaHandler(cfg.StaticDir))

	log.Printf("DockFile Hub listening on %s (data=%s, static=%s)", cfg.ListenAddr, cfg.DataDir, cfg.StaticDir)
	if err := http.ListenAndServe(cfg.ListenAddr, mux); err != nil {
		log.Fatalf("hub server error: %v", err)
	}
}

// AuthManager handles signed HttpOnly session cookies without external dependencies.
type AuthManager struct {
	password     []byte
	secret       []byte
	cookieSecure bool
}

const sessionCookieName = "dockfile_session"

func NewAuthManager(password string, secret []byte, cookieSecure bool) *AuthManager {
	return &AuthManager{
		password:     []byte(password),
		secret:       secret,
		cookieSecure: cookieSecure,
	}
}

func (a *AuthManager) signToken(exp int64) string {
	payload := fmt.Sprintf("admin:%d", exp)
	mac := hmac.New(sha256.New, a.secret)
	mac.Write([]byte(payload))
	sig := base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
	return base64.RawURLEncoding.EncodeToString([]byte(payload)) + "." + sig
}

func (a *AuthManager) verifyToken(token string) bool {
	parts := strings.Split(token, ".")
	if len(parts) != 2 {
		return false
	}
	rawPayload, err := base64.RawURLEncoding.DecodeString(parts[0])
	if err != nil {
		return false
	}
	mac := hmac.New(sha256.New, a.secret)
	mac.Write(rawPayload)
	expectedSig := base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
	if subtle.ConstantTimeCompare([]byte(parts[1]), []byte(expectedSig)) != 1 {
		return false
	}
	fields := strings.Split(string(rawPayload), ":")
	if len(fields) != 2 || fields[0] != "admin" {
		return false
	}
	exp, err := strconv.ParseInt(fields[1], 10, 64)
	if err != nil {
		return false
	}
	return time.Now().Unix() < exp
}

func (a *AuthManager) isAuthenticated(r *http.Request) bool {
	c, err := r.Cookie(sessionCookieName)
	if err != nil {
		return false
	}
	return a.verifyToken(c.Value)
}

func (a *AuthManager) RequireAuth(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !a.isAuthenticated(r) {
			writeError(w, http.StatusUnauthorized, "authentication required")
			return
		}
		next.ServeHTTP(w, r)
	})
}

func (a *AuthManager) HandleLogin(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Password string `json:"password"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	if subtle.ConstantTimeCompare([]byte(body.Password), a.password) != 1 {
		writeError(w, http.StatusUnauthorized, "invalid password")
		return
	}

	exp := time.Now().Add(7 * 24 * time.Hour)
	http.SetCookie(w, &http.Cookie{
		Name:     sessionCookieName,
		Value:    a.signToken(exp.Unix()),
		Path:     "/",
		Expires:  exp,
		HttpOnly: true,
		Secure:   a.cookieSecure,
		SameSite: http.SameSiteLaxMode,
	})
	writeJSON(w, http.StatusOK, map[string]any{"authenticated": true})
}

func (a *AuthManager) HandleLogout(w http.ResponseWriter, r *http.Request) {
	http.SetCookie(w, &http.Cookie{
		Name:     sessionCookieName,
		Value:    "",
		Path:     "/",
		MaxAge:   -1,
		HttpOnly: true,
		Secure:   a.cookieSecure,
		SameSite: http.SameSiteLaxMode,
	})
	writeJSON(w, http.StatusOK, map[string]any{"authenticated": false})
}

func (a *AuthManager) HandleMe(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{
		"authenticated": a.isAuthenticated(r),
	})
}

func spaHandler(staticDir string) http.Handler {
	fs := http.FileServer(http.Dir(staticDir))
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasPrefix(r.URL.Path, "/api/") {
			writeError(w, http.StatusNotFound, "not found")
			return
		}
		clean := filepath.Clean(r.URL.Path)
		target := filepath.Join(staticDir, clean)
		if info, err := os.Stat(target); err == nil && !info.IsDir() {
			fs.ServeHTTP(w, r)
			return
		}
		http.ServeFile(w, r, filepath.Join(staticDir, "index.html"))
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

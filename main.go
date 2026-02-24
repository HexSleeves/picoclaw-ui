package main

import (
	"bufio"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

const (
	picoclawDir = "/home/exedev/.picoclaw"
	listenAddr  = ":8003"
)

// Session represents a chat session
type Session struct {
	Key      string    `json:"key"`
	Messages []Message `json:"messages"`
	Created  string    `json:"created"`
	Updated  string    `json:"updated"`
}

type Message struct {
	Role    string `json:"role"`
	Content string `json:"content"`
}

type ChatRequest struct {
	Message    string `json:"message"`
	SessionKey string `json:"session_key"`
}

type ChatResponse struct {
	Response string `json:"response"`
	Error    string `json:"error,omitempty"`
}

type StatusResponse struct {
	Config     map[string]interface{} `json:"config"`
	Skills     []string               `json:"skills"`
	Sessions   []SessionInfo          `json:"sessions"`
	Memory     string                 `json:"memory"`
	Identity   string                 `json:"identity"`
	Soul       string                 `json:"soul"`
	CronJobs   json.RawMessage        `json:"cron_jobs"`
	GatewayUp  bool                   `json:"gateway_up"`
}

type SessionInfo struct {
	Key          string `json:"key"`
	MessageCount int    `json:"message_count"`
	Created      string `json:"created"`
	Updated      string `json:"updated"`
}

type StreamEvent struct {
	Type    string `json:"type"` // "chunk", "done", "error"
	Content string `json:"content"`
}

var (
	agentMu sync.Mutex // serialize agent calls
)

func main() {
	mux := http.NewServeMux()

	// API routes
	mux.HandleFunc("/api/chat", handleChat)
	mux.HandleFunc("/api/chat/stream", handleChatStream)
	mux.HandleFunc("/api/status", handleStatus)
	mux.HandleFunc("/api/sessions", handleSessions)
	mux.HandleFunc("/api/sessions/", handleSessionDetail)
	mux.HandleFunc("/api/config", handleConfig)

	// Serve static files
	mux.Handle("/", http.FileServer(http.Dir("static")))

	log.Printf("🦞 PicoClaw UI starting on %s", listenAddr)
	if err := http.ListenAndServe(listenAddr, corsMiddleware(mux)); err != nil {
		log.Fatal(err)
	}
}

func corsMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Access-Control-Allow-Origin", "*")
		w.Header().Set("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
		w.Header().Set("Access-Control-Allow-Headers", "Content-Type")
		if r.Method == "OPTIONS" {
			w.WriteHeader(http.StatusOK)
			return
		}
		next.ServeHTTP(w, r)
	})
}

func handleChat(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}

	var req ChatRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		jsonError(w, "invalid request", http.StatusBadRequest)
		return
	}

	if req.Message == "" {
		jsonError(w, "message is required", http.StatusBadRequest)
		return
	}

	sessionKey := req.SessionKey
	if sessionKey == "" {
		sessionKey = "web:default"
	}

	agentMu.Lock()
	defer agentMu.Unlock()

	ctx, cancel := context.WithTimeout(r.Context(), 120*time.Second)
	defer cancel()

	response, err := runAgent(ctx, req.Message, sessionKey)
	if err != nil {
		jsonError(w, fmt.Sprintf("agent error: %v", err), http.StatusInternalServerError)
		return
	}

	jsonResponse(w, ChatResponse{Response: response})
}

func handleChatStream(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}

	var req ChatRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "invalid request", http.StatusBadRequest)
		return
	}

	if req.Message == "" {
		http.Error(w, "message is required", http.StatusBadRequest)
		return
	}

	sessionKey := req.SessionKey
	if sessionKey == "" {
		sessionKey = "web:default"
	}

	// SSE headers
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-cache")
	w.Header().Set("Connection", "keep-alive")

	flusher, ok := w.(http.Flusher)
	if !ok {
		http.Error(w, "streaming not supported", http.StatusInternalServerError)
		return
	}

	agentMu.Lock()
	defer agentMu.Unlock()

	ctx, cancel := context.WithTimeout(r.Context(), 120*time.Second)
	defer cancel()

	cmd := exec.CommandContext(ctx, "picoclaw", "agent", "-m", req.Message, "-s", sessionKey)
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		sendSSE(w, flusher, StreamEvent{Type: "error", Content: err.Error()})
		return
	}
	cmd.Stderr = cmd.Stdout

	if err := cmd.Start(); err != nil {
		sendSSE(w, flusher, StreamEvent{Type: "error", Content: err.Error()})
		return
	}

	scanner := bufio.NewScanner(stdout)
	scanner.Buffer(make([]byte, 1024*1024), 1024*1024)
	var fullResponse strings.Builder

	for scanner.Scan() {
		line := scanner.Text()
		fullResponse.WriteString(line)
		fullResponse.WriteString("\n")
		sendSSE(w, flusher, StreamEvent{Type: "chunk", Content: line + "\n"})
	}

	cmd.Wait()

	// Clean up the response (remove the picoclaw emoji prefix)
	result := cleanAgentResponse(fullResponse.String())
	sendSSE(w, flusher, StreamEvent{Type: "done", Content: result})
}

func sendSSE(w http.ResponseWriter, flusher http.Flusher, event StreamEvent) {
	data, _ := json.Marshal(event)
	fmt.Fprintf(w, "data: %s\n\n", data)
	flusher.Flush()
}

func handleStatus(w http.ResponseWriter, r *http.Request) {
	status := StatusResponse{}

	// Read config (sanitized)
	status.Config = readSanitizedConfig()

	// Read skills
	status.Skills = readSkills()

	// Read sessions
	status.Sessions = readSessionList()

	// Read memory
	status.Memory = readFile(filepath.Join(picoclawDir, "workspace", "memory", "MEMORY.md"))

	// Read identity
	status.Identity = readFile(filepath.Join(picoclawDir, "workspace", "IDENTITY.md"))

	// Read soul
	status.Soul = readFile(filepath.Join(picoclawDir, "workspace", "SOUL.md"))

	// Read cron jobs
	status.CronJobs = readJSONFile(filepath.Join(picoclawDir, "cron", "jobs.json"))

	// Check gateway health
	status.GatewayUp = checkGateway()

	jsonResponse(w, status)
}

func handleSessions(w http.ResponseWriter, r *http.Request) {
	sessions := readSessionList()
	jsonResponse(w, sessions)
}

func handleSessionDetail(w http.ResponseWriter, r *http.Request) {
	// Extract session key from path: /api/sessions/{key}
	key := strings.TrimPrefix(r.URL.Path, "/api/sessions/")
	if key == "" {
		jsonError(w, "session key required", http.StatusBadRequest)
		return
	}

	session := readSession(key)
	if session == nil {
		jsonError(w, "session not found", http.StatusNotFound)
		return
	}

	jsonResponse(w, session)
}

func handleConfig(w http.ResponseWriter, r *http.Request) {
	cfg := readSanitizedConfig()
	jsonResponse(w, cfg)
}

// --- Agent interaction ---

func runAgent(ctx context.Context, message, sessionKey string) (string, error) {
	cmd := exec.CommandContext(ctx, "picoclaw", "agent", "-m", message, "-s", sessionKey)
	output, err := cmd.CombinedOutput()
	if err != nil {
		return "", fmt.Errorf("%v: %s", err, string(output))
	}
	return cleanAgentResponse(string(output)), nil
}

func cleanAgentResponse(raw string) string {
	// picoclaw agent outputs: "🦞 <response>"
	raw = strings.TrimSpace(raw)
	// Remove the lobster emoji prefix
	if strings.HasPrefix(raw, "🦞") {
		raw = strings.TrimPrefix(raw, "🦞")
		raw = strings.TrimSpace(raw)
	}
	return raw
}

// --- File readers ---

func readFile(path string) string {
	data, err := os.ReadFile(path)
	if err != nil {
		return ""
	}
	return string(data)
}

func readJSONFile(path string) json.RawMessage {
	data, err := os.ReadFile(path)
	if err != nil {
		return json.RawMessage("[]")
	}
	// Validate it's valid JSON
	var js json.RawMessage
	if json.Unmarshal(data, &js) != nil {
		return json.RawMessage("[]")
	}
	return js
}

func readSanitizedConfig() map[string]interface{} {
	data, err := os.ReadFile(filepath.Join(picoclawDir, "config.json"))
	if err != nil {
		return map[string]interface{}{"error": "could not read config"}
	}

	var cfg map[string]interface{}
	if err := json.Unmarshal(data, &cfg); err != nil {
		return map[string]interface{}{"error": "invalid config"}
	}

	// Sanitize: mask API keys
	sanitizeKeys(cfg)
	return cfg
}

func sanitizeKeys(m map[string]interface{}) {
	for k, v := range m {
		switch val := v.(type) {
		case string:
			lk := strings.ToLower(k)
			if (strings.Contains(lk, "key") || strings.Contains(lk, "token") || strings.Contains(lk, "secret")) && len(val) > 8 {
				m[k] = val[:4] + "..." + val[len(val)-4:]
			}
		case map[string]interface{}:
			sanitizeKeys(val)
		}
	}
}

func readSkills() []string {
	skillsDir := filepath.Join(picoclawDir, "workspace", "skills")
	entries, err := os.ReadDir(skillsDir)
	if err != nil {
		return nil
	}
	var skills []string
	for _, e := range entries {
		if e.IsDir() {
			skills = append(skills, e.Name())
		}
	}
	return skills
}

func readSessionList() []SessionInfo {
	sessDir := filepath.Join(picoclawDir, "sessions")
	entries, err := os.ReadDir(sessDir)
	if err != nil {
		return nil
	}

	var sessions []SessionInfo
	for _, e := range entries {
		if !strings.HasSuffix(e.Name(), ".json") {
			continue
		}

		data, err := os.ReadFile(filepath.Join(sessDir, e.Name()))
		if err != nil {
			continue
		}

		var sess Session
		if err := json.Unmarshal(data, &sess); err != nil {
			continue
		}

		key := sess.Key
		if key == "" {
			key = strings.TrimSuffix(e.Name(), ".json")
		}
		if key == "" || key == "." {
			key = "telegram:default"
		}

		sessions = append(sessions, SessionInfo{
			Key:          key,
			MessageCount: len(sess.Messages),
			Created:      sess.Created,
			Updated:      sess.Updated,
		})
	}
	return sessions
}

func readSession(key string) *Session {
	sessDir := filepath.Join(picoclawDir, "sessions")

	// Build candidates for file lookup
	candidates := []string{
		filepath.Join(sessDir, key+".json"),
		filepath.Join(sessDir, strings.ReplaceAll(key, ":", "%3A")+".json"),
	}

	// For the special renamed key, look at .json (empty-key session)
	if key == "telegram:default" {
		candidates = append([]string{filepath.Join(sessDir, ".json")}, candidates...)
	}

	// Scan all files as fallback
	entries, _ := os.ReadDir(sessDir)
	for _, e := range entries {
		if strings.HasSuffix(e.Name(), ".json") {
			candidates = append(candidates, filepath.Join(sessDir, e.Name()))
		}
	}

	for _, path := range candidates {
		data, err := os.ReadFile(path)
		if err != nil {
			continue
		}

		var sess Session
		if err := json.Unmarshal(data, &sess); err != nil {
			continue
		}

		fileKey := strings.TrimSuffix(filepath.Base(path), ".json")
		if fileKey == "" || fileKey == "." {
			fileKey = "telegram:default"
		}

		if sess.Key == key || fileKey == key {
			if sess.Key == "" {
				sess.Key = fileKey
			}
			return &sess
		}
	}
	return nil
}

func checkGateway() bool {
	// First try the health endpoint
	client := http.Client{Timeout: 2 * time.Second}
	resp, err := client.Get("http://localhost:18790/health")
	if err == nil {
		defer resp.Body.Close()
		body, _ := io.ReadAll(resp.Body)
		var health struct {
			Status string `json:"status"`
		}
		json.Unmarshal(body, &health)
		if health.Status == "ok" {
			return true
		}
	}
	// Fallback: check if picoclaw gateway process is running
	out, err := exec.Command("pgrep", "-f", "picoclaw gateway").Output()
	return err == nil && len(strings.TrimSpace(string(out))) > 0
}

// --- JSON helpers ---

func jsonResponse(w http.ResponseWriter, data interface{}) {
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(data)
}

func jsonError(w http.ResponseWriter, msg string, code int) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	json.NewEncoder(w).Encode(map[string]string{"error": msg})
}

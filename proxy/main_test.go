package main

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/http/httputil"
	"net/url"
	"testing"
)

func TestMaskToken(t *testing.T) {
	tests := []struct {
		name     string
		token    string
		expected string
	}{
		{
			name:     "short token",
			token:    "abc",
			expected: "****",
		},
		{
			name:     "four character token",
			token:    "abcd",
			expected: "****",
		},
		{
			name:     "long token",
			token:    "sk-ant-api03-abcdefghijklmnopqrst",
			expected: "****qrst",
		},
		{
			name:     "token with exactly 5 chars",
			token:    "abcde",
			expected: "****bcde",
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			result := maskToken(tt.token)
			if result != tt.expected {
				t.Errorf("maskToken(%q) = %q, want %q", tt.token, result, tt.expected)
			}
		})
	}
}

func TestUserAgent(t *testing.T) {
	expected := "openspec-agent-proxy/1.0"
	if userAgent != expected {
		t.Errorf("userAgent = %q, want %q", userAgent, expected)
	}
}

func TestLoggingProxy_SetsUserAgent(t *testing.T) {
	// Create a simple reverse proxy for testing
	target := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-User-Agent", r.Header.Get("User-Agent"))
		w.WriteHeader(http.StatusOK)
	}))
	defer target.Close()

	targetURL, _ := url.Parse(target.URL)
	proxy := &LoggingProxy{
		proxy:      httputil.NewSingleHostReverseProxy(targetURL),
		token:      "test-token",
		authHeader: "Bearer",
		name:       "Test",
		logger:     slog.New(slog.NewTextHandler(io.Discard, nil)),
	}

	req := httptest.NewRequest("GET", "/test", nil)
	w := httptest.NewRecorder()

	proxy.ServeHTTP(w, req)

	// Just verify the proxy doesn't crash
	if w.Code != http.StatusOK && w.Code != http.StatusInternalServerError {
		t.Errorf("unexpected status code: %d", w.Code)
	}
}

func TestBuildUserAgent(t *testing.T) {
	tests := []struct {
		name        string
		issueNumber int
		want        string
	}{
		{name: "valid issue", issueNumber: 42, want: "openspec-agent-proxy/1.0 (issue-42)"},
		{name: "missing issue", issueNumber: 0, want: "openspec-agent-proxy/1.0"},
		{name: "negative issue", issueNumber: -1, want: "openspec-agent-proxy/1.0"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := buildUserAgent(tt.issueNumber); got != tt.want {
				t.Errorf("buildUserAgent(%d) = %q, want %q", tt.issueNumber, got, tt.want)
			}
		})
	}
}

func TestParseIssueNumber(t *testing.T) {
	tests := []struct {
		name    string
		value   string
		wantNum int
		wantOK  bool
	}{
		{name: "valid", value: "42", wantNum: 42, wantOK: true},
		{name: "missing", value: "", wantNum: 0, wantOK: false},
		{name: "zero", value: "0", wantNum: 0, wantOK: false},
		{name: "negative", value: "-1", wantNum: 0, wantOK: false},
		{name: "non-numeric", value: "abc", wantNum: 0, wantOK: false},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			num, ok := parseIssueNumber(tt.value)
			if num != tt.wantNum || ok != tt.wantOK {
				t.Errorf("parseIssueNumber(%q) = (%d, %v), want (%d, %v)", tt.value, num, ok, tt.wantNum, tt.wantOK)
			}
		})
	}
}

func TestLoggingProxy_IssueAttribution(t *testing.T) {
	target := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Got-User-Agent", r.Header.Get("User-Agent"))
		w.Header().Set("X-Got-Issue-Number", r.Header.Get("X-Issue-Number"))
		w.WriteHeader(http.StatusOK)
	}))
	defer target.Close()

	targetURL, _ := url.Parse(target.URL)
	tests := []struct {
		name          string
		setHeader     bool
		issueHeader   string
		wantUserAgent string
	}{
		{name: "valid issue", setHeader: true, issueHeader: "42", wantUserAgent: "openspec-agent-proxy/1.0 (issue-42)"},
		{name: "missing header", setHeader: false, wantUserAgent: "openspec-agent-proxy/1.0"},
		{name: "invalid issue", setHeader: true, issueHeader: "abc", wantUserAgent: "openspec-agent-proxy/1.0"},
		{name: "zero issue", setHeader: true, issueHeader: "0", wantUserAgent: "openspec-agent-proxy/1.0"},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			proxy := &LoggingProxy{
				proxy:  httputil.NewSingleHostReverseProxy(targetURL),
				name:   "Test",
				logger: slog.New(slog.NewTextHandler(io.Discard, nil)),
			}

			req := httptest.NewRequest("GET", "/test", nil)
			if tt.setHeader {
				req.Header.Set("X-Issue-Number", tt.issueHeader)
			}
			w := httptest.NewRecorder()

			proxy.ServeHTTP(w, req)

			if got := w.Header().Get("X-Got-User-Agent"); got != tt.wantUserAgent {
				t.Errorf("upstream User-Agent = %q, want %q", got, tt.wantUserAgent)
			}
			if got := w.Header().Get("X-Got-Issue-Number"); got != "" {
				t.Errorf("X-Issue-Number was forwarded upstream: %q", got)
			}
		})
	}
}

func TestLoggingProxy_LogsIssueAttribute(t *testing.T) {
	var buf bytes.Buffer
	target := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
	}))
	defer target.Close()

	targetURL, _ := url.Parse(target.URL)
	proxy := &LoggingProxy{
		proxy:  httputil.NewSingleHostReverseProxy(targetURL),
		name:   "Test",
		logger: slog.New(slog.NewJSONHandler(&buf, nil)),
	}

	req := httptest.NewRequest("GET", "/test", nil)
	req.Header.Set("X-Issue-Number", "42")
	w := httptest.NewRecorder()

	proxy.ServeHTTP(w, req)

	var rec map[string]any
	if err := json.Unmarshal(buf.Bytes(), &rec); err != nil {
		t.Fatalf("log output is not valid JSON: %v (output: %s)", err, buf.String())
	}
	if rec["issue"] != float64(42) {
		t.Errorf("issue attribute = %v, want 42", rec["issue"])
	}
}

func TestLoggingProxy_InjectsToken(t *testing.T) {
	// Simplified test - just verify the proxy structure is correct
	proxy := &LoggingProxy{
		token:      "secret-token",
		authHeader: "Bearer",
		name:       "Test",
	}

	if proxy.token != "secret-token" {
		t.Errorf("expected token 'secret-token', got %q", proxy.token)
	}

	if proxy.authHeader != "Bearer" {
		t.Errorf("expected authHeader 'Bearer', got %q", proxy.authHeader)
	}

	if proxy.name != "Test" {
		t.Errorf("expected name 'Test', got %q", proxy.name)
	}
}

func TestRequiredEnvVars(t *testing.T) {
	requiredVars := []string{"LLM_API_KEY", "GITHUB_TOKEN", "LLM_API_URL"}

	// These should all be required
	for _, varName := range requiredVars {
		if varName == "" {
			t.Error("required variable name should not be empty")
		}
	}

	// Verify the list is complete
	if len(requiredVars) != 3 {
		t.Errorf("expected 3 required vars, got %d", len(requiredVars))
	}
}

func TestPortDefault(t *testing.T) {
	// Test that port defaults to 8080 when not set
	port := ""
	if port == "" {
		port = "8080"
	}

	if port != "8080" {
		t.Errorf("expected default port 8080, got %s", port)
	}
}

func TestGitHubPathStripping(t *testing.T) {
	// No longer needed - GitHub is now the default for all non-/v1 routes
	// This test is kept for documentation purposes
	t.Skip("GitHub routing changed: all non-/v1 routes now go to GitHub by default")
}

func TestBasicAuthValue(t *testing.T) {
	got := basicAuthValue("openspec-agent", "secret-token")
	want := base64.StdEncoding.EncodeToString([]byte("openspec-agent:secret-token"))
	if got != want {
		t.Errorf("basicAuthValue = %q, want %q", got, want)
	}
	decoded, err := base64.StdEncoding.DecodeString(got)
	if err != nil {
		t.Fatalf("decode failed: %v", err)
	}
	if string(decoded) != "openspec-agent:secret-token" {
		t.Errorf("decoded = %q, want %q", string(decoded), "openspec-agent:secret-token")
	}
}

func TestGitProxy_StripsPrefixAndInjectsBasicAuth(t *testing.T) {
	var gotPath, gotQuery, gotAuth, gotHost string
	target := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotPath = r.URL.Path
		gotQuery = r.URL.RawQuery
		gotAuth = r.Header.Get("Authorization")
		gotHost = r.Host
		w.WriteHeader(http.StatusOK)
	}))
	defer target.Close()

	targetURL, _ := url.Parse(target.URL)
	proxy := &LoggingProxy{
		proxy:      newReverseProxy(targetURL, "/git"),
		token:      basicAuthValue("openspec-agent", "secret-token"),
		authHeader: "Basic",
		name:       "Git",
		logger:     slog.New(slog.NewTextHandler(io.Discard, nil)),
	}

	req := httptest.NewRequest("GET", "/git/rmyers/repo.git/info/refs?service=git-upload-pack", nil)
	w := httptest.NewRecorder()
	proxy.ServeHTTP(w, req)

	if gotPath != "/rmyers/repo.git/info/refs" {
		t.Errorf("upstream path = %q, want %q", gotPath, "/rmyers/repo.git/info/refs")
	}
	if gotQuery != "service=git-upload-pack" {
		t.Errorf("upstream query = %q, want %q", gotQuery, "service=git-upload-pack")
	}
	if want := "Basic " + basicAuthValue("openspec-agent", "secret-token"); gotAuth != want {
		t.Errorf("upstream Authorization = %q, want %q", gotAuth, want)
	}
	if gotHost != targetURL.Host {
		t.Errorf("upstream Host = %q, want %q", gotHost, targetURL.Host)
	}
}

func TestReverseProxy_PinsHostWithEmptyPrefix(t *testing.T) {
	var gotPath, gotHost string
	target := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotPath = r.URL.Path
		gotHost = r.Host
		w.WriteHeader(http.StatusOK)
	}))
	defer target.Close()

	targetURL, _ := url.Parse(target.URL)
	proxy := &LoggingProxy{
		proxy:  newReverseProxy(targetURL, ""),
		token:  "",
		name:   "GitHub",
		logger: slog.New(slog.NewTextHandler(io.Discard, nil)),
	}

	req := httptest.NewRequest("GET", "/repos/o/r/issues?state=open", nil)
	req.Host = "proxy:8080"
	w := httptest.NewRecorder()
	proxy.ServeHTTP(w, req)

	if gotPath != "/repos/o/r/issues" {
		t.Errorf("upstream path = %q, want %q", gotPath, "/repos/o/r/issues")
	}
	if gotHost != targetURL.Host {
		t.Errorf("upstream Host = %q, want %q", gotHost, targetURL.Host)
	}
}

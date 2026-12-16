package main

import (
	"encoding/base64"
	"log/slog"
	"net/http"
	"net/http/httputil"
	"net/url"
	"os"
	"strconv"
	"strings"
	"time"

	"github.com/lmittmann/tint"
)

const userAgent = "openspec-agent-proxy/1.0"

const issueHeader = "X-Issue-Number"

// gitPrefix is the path prefix the agent container's git uses (via
// url.insteadOf) so smart-HTTP requests reach this proxy instead of github.com.
const gitPrefix = "/git"

// LoggingProxy wraps a reverse proxy with logging and token injection
type LoggingProxy struct {
	proxy      *httputil.ReverseProxy
	token      string
	authHeader string
	name       string
	logger     *slog.Logger
}

// newLogger returns a structured logger with colored console output to stderr.
func newLogger() *slog.Logger {
	return slog.New(tint.NewHandler(os.Stderr, nil))
}

// buildUserAgent returns the upstream User-Agent, appending the issue
// attribution comment when a positive issue number is provided.
func buildUserAgent(issueNumber int) string {
	if issueNumber > 0 {
		return userAgent + " (issue-" + strconv.Itoa(issueNumber) + ")"
	}
	return userAgent
}

// parseIssueNumber parses an X-Issue-Number header value, accepting only
// positive integers.
func parseIssueNumber(value string) (int, bool) {
	n, err := strconv.Atoi(value)
	if err != nil || n <= 0 {
		return 0, false
	}
	return n, true
}

// newReverseProxy returns a reverse proxy for target that strips the given
// path prefix (a no-op when empty) and pins the outbound Host header to the
// target host. Pinning matters: upstreams like api.github.com reject requests
// whose Host header names the proxy instead of the upstream.
func newReverseProxy(target *url.URL, prefix string) *httputil.ReverseProxy {
	rp := httputil.NewSingleHostReverseProxy(target)
	original := rp.Director
	rp.Director = func(r *http.Request) {
		original(r)
		r.URL.Path = strings.TrimPrefix(r.URL.Path, prefix)
		if r.URL.Path == "" {
			r.URL.Path = "/"
		}
		r.Host = target.Host
	}
	return rp
}

// basicAuthValue returns the value for an HTTP Basic Authorization header from
// a username and token. GitHub ignores the username for PAT auth but requires
// it to be non-empty.
func basicAuthValue(username, token string) string {
	return base64.StdEncoding.EncodeToString([]byte(username + ":" + token))
}

// ServeHTTP logs requests and injects authentication tokens
func (lp *LoggingProxy) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	start := time.Now()

	issueNumber, attributed := parseIssueNumber(r.Header.Get(issueHeader))
	r.Header.Del(issueHeader)

	// Set custom user agent with issue attribution when present
	r.Header.Set("User-Agent", buildUserAgent(issueNumber))

	// Inject authentication token
	if lp.token != "" {
		r.Header.Set("Authorization", lp.authHeader+" "+lp.token)
	}

	// Forward request
	lp.proxy.ServeHTTP(w, r)

	attrs := []any{
		slog.String("upstream", lp.name),
		slog.String("method", r.Method),
		slog.String("path", r.URL.Path),
		slog.String("remote_addr", r.RemoteAddr),
		slog.Duration("duration", time.Since(start)),
	}
	if attributed {
		attrs = append(attrs, slog.Int("issue", issueNumber))
	}

	lp.logger.Info("request", attrs...)
}

func main() {
	logger := newLogger()

	// Validate required environment variables
	requiredVars := []string{"LLM_API_KEY", "GITHUB_TOKEN", "LLM_API_URL"}
	for _, varName := range requiredVars {
		if os.Getenv(varName) == "" {
			logger.Error("missing required environment variable", "var", varName)
			os.Exit(1)
		}
	}

	// Hardening guards: refuse to run as root, and refuse a signing key file
	// readable by group or other, before loading any credential. The proxy
	// image declares a non-root USER (uid 1001); running as root means the
	// image or deployment is misconfigured and secrets could be read directly.
	if os.Geteuid() == 0 {
		logger.Error("refusing to run as root; the proxy image must declare a non-root USER")
		os.Exit(1)
	}

	signingKeyPath := os.Getenv("SIGNING_KEY_PATH")
	if signingKeyPath == "" {
		signingKeyPath = defaultSigningKeyPath
	}
	agentSocketPath := os.Getenv("AGENT_SOCKET_PATH")
	if agentSocketPath == "" {
		agentSocketPath = defaultAgentSocketPath
	}

	signer, err := loadSigningKey(signingKeyPath)
	if err != nil {
		logger.Error("signing key unavailable", "err", err)
		os.Exit(1)
	}
	signingAgent := &signingAgent{signer: signer, logger: logger}
	agentLn, err := startAgentSocket(agentSocketPath, signingAgent, logger)
	if err != nil {
		logger.Error("agent socket failed", "err", err)
		os.Exit(1)
	}
	defer agentLn.Close()

	port := os.Getenv("PROXY_PORT")
	if port == "" {
		port = "8080"
	}

	// LLM API proxy. The request path is forwarded verbatim to the LLM host:
	// the SDK's base URL already carries the API path prefix (e.g. /v1), so
	// joining LLM_API_URL's own path would double it (/v1/v1/...). Only the
	// scheme and host of LLM_API_URL are used.
	llmURL, err := url.Parse(os.Getenv("LLM_API_URL"))
	if err != nil {
		logger.Error("invalid LLM_API_URL", "err", err)
		os.Exit(1)
	}

	llmProxy := &LoggingProxy{
		proxy:      newReverseProxy(&url.URL{Scheme: llmURL.Scheme, Host: llmURL.Host}, ""),
		token:      os.Getenv("LLM_API_KEY"),
		authHeader: "Bearer",
		name:       "LLM",
		logger:     logger,
	}

	// GitHub API proxy
	ghURL, err := url.Parse("https://api.github.com")
	if err != nil {
		logger.Error("invalid GitHub URL", "err", err)
		os.Exit(1)
	}

	ghProxy := &LoggingProxy{
		proxy:      newReverseProxy(ghURL, ""),
		token:      os.Getenv("GITHUB_TOKEN"),
		authHeader: "token",
		name:       "GitHub",
		logger:     logger,
	}

	// Git smart-HTTP proxy. The agent container's git is rewritten (via
	// url.insteadOf) to http://<proxy>/git/..., so requests arrive as plain
	// HTTP. Strip the prefix, forward to github.com over HTTPS, and inject
	// Basic auth so the token never reaches the agent container.
	gitURL, err := url.Parse("https://github.com")
	if err != nil {
		logger.Error("invalid GitHub git URL", "err", err)
		os.Exit(1)
	}

	gitUsername := os.Getenv("GIT_AUTH_USERNAME")
	if gitUsername == "" {
		gitUsername = "openspec-agent"
	}

	gitProxy := &LoggingProxy{
		proxy:      newReverseProxy(gitURL, gitPrefix),
		token:      basicAuthValue(gitUsername, os.Getenv("GITHUB_TOKEN")),
		authHeader: "Basic",
		name:       "Git",
		logger:     logger,
	}

	// Health check endpoint
	http.HandleFunc("/health", func(w http.ResponseWriter, r *http.Request) {
		logger.Info("request",
			slog.String("upstream", "health"),
			slog.String("method", r.Method),
			slog.String("path", r.URL.Path),
			slog.String("remote_addr", r.RemoteAddr),
		)
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusOK)
		w.Write([]byte(`{"status":"ok","service":"openspec-agent-proxy"}`))
	})

	// Route LLM requests (only /v1/*)
	http.HandleFunc("/v1/", func(w http.ResponseWriter, r *http.Request) {
		llmProxy.ServeHTTP(w, r)
	})

	// Route git smart-HTTP requests to github.com
	http.HandleFunc(gitPrefix+"/", gitProxy.ServeHTTP)

	// Everything else goes to GitHub
	http.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		// Skip health check
		if r.URL.Path == "/health" {
			http.NotFound(w, r)
			return
		}
		ghProxy.ServeHTTP(w, r)
	})

	logger.Info("openspec-agent-proxy starting")
	logger.Info("listening", slog.String("port", port))
	logger.Info("ssh-agent socket", slog.String("path", agentSocketPath), slog.String("key", signingKeyPath))
	logger.Info("llm api url", slog.String("url", os.Getenv("LLM_API_URL")))
	logger.Info("llm api key", slog.String("key", maskToken(os.Getenv("LLM_API_KEY"))))
	logger.Info("github token", slog.String("token", maskToken(os.Getenv("GITHUB_TOKEN"))))
	logger.Info("git proxy", slog.String("url", "https://github.com"), slog.String("auth-user", gitUsername))

	if err := http.ListenAndServe(":"+port, nil); err != nil {
		logger.Error("server failed", "err", err)
		os.Exit(1)
	}
}

// maskToken hides all but the last 4 characters of a token
func maskToken(token string) string {
	if len(token) <= 4 {
		return "****"
	}
	return "****" + token[len(token)-4:]
}

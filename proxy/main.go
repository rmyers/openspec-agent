package main

import (
	"log/slog"
	"net/http"
	"net/http/httputil"
	"net/url"
	"os"
	"strconv"
	"time"

	"github.com/lmittmann/tint"
)

const userAgent = "openspec-agent-proxy/1.0"

const issueHeader = "X-Issue-Number"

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

	port := os.Getenv("PROXY_PORT")
	if port == "" {
		port = "8080"
	}

	// LLM API proxy
	llmURL, err := url.Parse(os.Getenv("LLM_API_URL"))
	if err != nil {
		logger.Error("invalid LLM_API_URL", "err", err)
		os.Exit(1)
	}

	llmProxy := &LoggingProxy{
		proxy:      httputil.NewSingleHostReverseProxy(llmURL),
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
		proxy:      httputil.NewSingleHostReverseProxy(ghURL),
		token:      os.Getenv("GITHUB_TOKEN"),
		authHeader: "token",
		name:       "GitHub",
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
	logger.Info("llm api url", slog.String("url", os.Getenv("LLM_API_URL")))
	logger.Info("llm api key", slog.String("key", maskToken(os.Getenv("LLM_API_KEY"))))
	logger.Info("github token", slog.String("token", maskToken(os.Getenv("GITHUB_TOKEN"))))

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

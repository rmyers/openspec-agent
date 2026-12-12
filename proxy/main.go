package main

import (
	"log"
	"net/http"
	"net/http/httputil"
	"net/url"
	"os"
	"time"
)

const userAgent = "openspec-agent-proxy/1.0"

// LoggingProxy wraps a reverse proxy with logging and token injection
type LoggingProxy struct {
	proxy      *httputil.ReverseProxy
	token      string
	authHeader string
	name       string
}

// ServeHTTP logs requests and injects authentication tokens
func (lp *LoggingProxy) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	start := time.Now()

	// Log request details
	log.Printf("[%s] %s %s from %s",
		lp.name,
		r.Method,
		r.URL.Path,
		r.RemoteAddr,
	)

	// Set custom user agent
	r.Header.Set("User-Agent", userAgent)

	// Inject authentication token
	if lp.token != "" {
		r.Header.Set("Authorization", lp.authHeader+" "+lp.token)
	}

	// Forward request and log completion
	lp.proxy.ServeHTTP(w, r)

	duration := time.Since(start)
	log.Printf("[%s] %s %s completed in %v",
		lp.name,
		r.Method,
		r.URL.Path,
		duration,
	)
}

func main() {
	// Validate required environment variables
	requiredVars := []string{"LLM_API_KEY", "GITHUB_TOKEN", "LLM_API_URL"}
	for _, varName := range requiredVars {
		if os.Getenv(varName) == "" {
			log.Fatalf("Missing required environment variable: %s", varName)
		}
	}

	port := os.Getenv("PROXY_PORT")
	if port == "" {
		port = "8080"
	}

	// LLM API proxy
	llmURL, err := url.Parse(os.Getenv("LLM_API_URL"))
	if err != nil {
		log.Fatalf("Invalid LLM_API_URL: %v", err)
	}

	llmProxy := &LoggingProxy{
		proxy:      httputil.NewSingleHostReverseProxy(llmURL),
		token:      os.Getenv("LLM_API_KEY"),
		authHeader: "Bearer",
		name:       "LLM",
	}

	// GitHub API proxy
	ghURL, err := url.Parse("https://api.github.com")
	if err != nil {
		log.Fatalf("Invalid GitHub URL: %v", err)
	}

	ghProxy := &LoggingProxy{
		proxy:      httputil.NewSingleHostReverseProxy(ghURL),
		token:      os.Getenv("GITHUB_TOKEN"),
		authHeader: "token",
		name:       "GitHub",
	}

	// Health check endpoint
	http.HandleFunc("/health", func(w http.ResponseWriter, r *http.Request) {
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

	log.Println("openspec-agent-proxy starting...")
	log.Printf("Listening on port %s", port)
	log.Printf("LLM API URL: %s", os.Getenv("LLM_API_URL"))
	log.Printf("LLM API Key: %s", maskToken(os.Getenv("LLM_API_KEY")))
	log.Printf("GitHub Token: %s", maskToken(os.Getenv("GITHUB_TOKEN")))

	if err := http.ListenAndServe(":"+port, nil); err != nil {
		log.Fatalf("Server failed: %v", err)
	}
}

// maskToken hides all but the last 4 characters of a token
func maskToken(token string) string {
	if len(token) <= 4 {
		return "****"
	}
	return "****" + token[len(token)-4:]
}

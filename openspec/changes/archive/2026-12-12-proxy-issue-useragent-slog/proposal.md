# Proposal

## Why

The Go proxy identifies all upstream traffic with a single static User-Agent (`openspec-agent-proxy/1.0`), so LLM providers and GitHub cannot tell which issue a request belongs to, and the proxy's plain-text `log` output is hard to scan when debugging a run. Issue-level attribution in the User-Agent plus structured `log/slog` logging with readable console formatting closes both gaps.

No upstream GitHub issue exists for this change (maintainer-driven request). Implementation branch: `proxy-issue-useragent-slog` (rename to `issue-<n>` if later filed as an issue).

## What Changes

- Proxy: when an incoming request carries issue attribution via an `X-Issue-Number` header, the proxy sets the upstream User-Agent to `openspec-agent-proxy/1.0 (issue-<n>)`; without the header it stays `openspec-agent-proxy/1.0`. The internal header is stripped before forwarding.
- Proxy: replace the `log` package with `log/slog` structured logging (method, path, remote address, duration, upstream name, issue number as attributes), rendered to the console through `github.com/lmittmann/tint` — a zero-dependency slog handler with colored output.
- Agent: each issue's Pi SDK session tags its provider requests with `X-Issue-Number: <n>` using an inline extension registered through the SDK's `before_provider_headers` hook, so the proxy can attribute requests per issue.
- Tests updated/added on both sides; `docs/architecture.md` logging section updated.

## Capabilities

### New Capabilities

(none)

### Modified Capabilities

- `proxy-auth`: the "Log all requests with custom user agent" requirement changes — User-Agent includes the issue number when attribution is provided, the internal attribution header is not forwarded upstream, and request logging becomes structured slog output with console formatting.
- `pi-session-management`: new requirement — the agent SHALL attach issue attribution to the requests its Pi sessions send to the proxy.

## Impact

- `proxy/main.go`, `proxy/main_test.go`: User-Agent construction, header handling, slog migration.
- `proxy/go.mod`: adds `github.com/lmittmann/tint` (zero transitive dependencies; verified).
- `src/agent.ts`: session creation gains an inline extension factory that injects the issue header; TypeScript strict mode applies.
- `docs/architecture.md`: request-logging section reflects slog output and issue attribution.
- No changes to routing (`/v1/*`, `/health`, GitHub default), credential injection, or Docker setup.

**Out of scope:** log-level configuration via env var; metrics/rate limiting; routing `gh` CLI traffic through the proxy; changing the credential-injection behavior; any change to workflow state tracking.

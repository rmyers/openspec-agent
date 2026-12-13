# Design

## Context

See proposal.md — Why. Current state that shapes the approach:

- `proxy/main.go` (Go 1.24, single static binary) runs two `LoggingProxy` instances — LLM (`/v1/*`) and GitHub (default route) — each setting a static `User-Agent: openspec-agent-proxy/1.0`, injecting a token, and logging via stdlib `log` to stderr.
- `src/agent.ts` creates one Pi SDK session per issue via `createAgentSession` with `ModelRuntime.create({ catalogBaseUrl: proxyUrl })`.
- SDK facts verified in `node_modules/@earendil-works/pi-coding-agent`:
  - The agent loop applies `transformHeaders` built from the `before_provider_headers` extension hook (`dist/core/sdk.js`), and `ModelRuntime.stream` applies it per request (`dist/core/model-runtime.js`).
  - `DefaultResourceLoader` accepts `extensionFactories?: InlineExtension[]` (`dist/core/resource-loader.d.ts`), so an agent can register an extension programmatically per session.
  - `CreateModelRuntimeOptions` and `CreateAgentSessionOptions` expose no direct per-request header option.
- Constraints: TypeScript strict mode; minimal dependencies (AGENTS.md); resume-safe per-step commits (openspec/config.yaml).

## Goals / Non-Goals

**Goals:**
- Per-issue attribution in the upstream User-Agent and in proxy logs.
- Structured `log/slog` logging with human-readable console formatting.
- Keep the proxy a single static binary; keep the added dependency zero-transitive.

**Non-Goals:**
- Log-level or output-format configuration via env vars.
- Metrics, rate limiting, routing changes, credential-injection changes.
- Attributing `gh` CLI traffic (it does not traverse the proxy).

## Decisions

### 1. Attribution transport: `X-Issue-Number` request header
The agent tags requests to the proxy with `X-Issue-Number: <n>`; the proxy reads it, validates a positive integer (`strconv.Atoi`, reject `<= 0`), and strips the header before forwarding.

Alternatives considered:
- **URL path prefix per issue** — only affects catalog fetches; provider API URLs are built from the provider `baseUrl`, not `catalogBaseUrl`. Rejected.
- **Per-issue proxy instance/port** — operational overhead, no benefit over a header. Rejected.
- **Static provider headers via `models.json`** — cannot vary per issue. Rejected.

### 2. User-Agent format: `openspec-agent-proxy/1.0 (issue-<n>)`
RFC 7231 product-token + comment syntax; keeps the existing product token stable for any upstream filters. The `userAgent` constant remains the base; a small helper builds the per-request value. Without attribution the header is unchanged (`openspec-agent-proxy/1.0`).

### 3. Logging: `log/slog` with `github.com/lmittmann/tint`
`tint` is a zero-dependency slog handler with colored console output (verified: its `go.mod` declares no requirements) — matches the requested "small console formatting library that works with slog and has zero deps".

Alternatives considered:
- `github.com/charmbracelet/log` — pulls lipgloss and friends; violates minimal-dependency convention. Rejected.
- Stdlib `TextHandler`/`JSONHandler` — no console formatting/colors. Rejected.

Implementation shape: one `*slog.Logger` (tint handler writing to `os.Stderr`, preserving the current stream that Docker captures) created in `main` and injected into `LoggingProxy` as a field, so tests can inject a buffer-backed handler. Request logs become structured records with attributes `upstream`, `method`, `path`, `remote_addr`, `duration`, and `issue` (when attributed); startup logs move to slog too; `maskToken` stays for secret printing.

### 4. Agent-side mechanism: inline extension via `extensionFactories`
A small `ExtensionFactory` registered through `DefaultResourceLoader({ extensionFactories: [...] })` registers a `before_provider_headers` handler that adds `X-Issue-Number: String(issue.number)` to every provider request of that session, closing over the issue number. Applied in each workflow's session-creation path (`runProposeWorkflow`, `runApplyWorkflow`, `runArchiveWorkflow`, `createSessionForIssue`).

Alternatives considered:
- Per-request options on `session.prompt()` — not exposed by the SDK. Rejected.
- Monkey-patching global fetch — fragile across SDK updates. Rejected.

### 5. Testing
- Go (`proxy/main_test.go`): table tests for the UA builder (with/without issue, invalid values), header-stripping via an httptest upstream that echoes request headers (extends the existing `TestLoggingProxy_SetsUserAgent` pattern), and slog attribute assertions using a buffer-backed handler.
- TypeScript (`src/test/`): unit test for the pure header-building helper, following the existing `node --test` pattern.
- Verification: `make proxy-test`, `npm run typecheck`, `npm run lint`, `npm test`.

## Risks / Trade-offs

- [tint adds a module dependency] → zero transitive dependencies (verified); binary remains static and single.
- [`before_provider_headers` covers provider API requests, not catalog fetches] → acceptable; catalog fetches are optional/rare and carry no issue context. Documented in code.
- [`X-Issue-Number` is caller-supplied; a non-agent caller could spoof attribution] → proxy is only reachable from the agent container on the Docker network; positive-integer validation bounds the impact.
- [Log format changes break any grep-based log tooling] → output is human-operated via `docker-compose logs`; old format was ad-hoc. Accepted.

## Migration Plan

No data migration. Deploy by rebuilding both containers (`docker-compose up -d --build`); agent and proxy changes are independent at the wire level (proxy ignores the header when absent, agent's header is ignored by an old proxy). Rollback: redeploy previous images.

## Open Questions

- Exact tint options (time/level formatting) — chosen during implementation; does not affect specs or tasks.

# Tasks

## 1. Proxy: structured slog logging

- [x] 1.1 Add `github.com/lmittmann/tint` to `proxy/go.mod` (zero transitive dependencies). Verify: `cd proxy && go get github.com/lmittmann/tint && go mod tidy && go build ./...` succeeds and `go.sum` lists only tint.
- [x] 1.2 Create a `*slog.Logger` with a tint handler writing to stderr in `main`, inject it into `LoggingProxy`, and replace all `log.Printf` request/startup logs with structured records (attributes: `upstream`, `method`, `path`, `remote_addr`, `duration`). Verify: `go build ./...` and `go vet ./...` pass, and a local run with dummy env vars prints colored structured log lines for startup and a `/health` request.

## 2. Proxy: issue attribution in User-Agent and logs

- [x] 2.1 Parse and validate `X-Issue-Number` (positive integer) in `LoggingProxy.ServeHTTP`; set the upstream User-Agent to `openspec-agent-proxy/1.0 (issue-<n>)` when valid (base UA otherwise), strip the header before forwarding, and add the `issue` attribute to log records when attributed. Verify: new Go tests pass via `make proxy-test` — table-driven UA builder (valid/invalid/missing values), httptest upstream echo proving the header is stripped and the UA is correct, and a buffer-backed slog handler asserting the `issue` attribute.
- [x] 2.2 Update the request-logging and user-agent sections of `docs/architecture.md` to describe the slog output, the `X-Issue-Number` attribution header, and the User-Agent format. Verify: documented log examples match output from a local smoke run of the proxy.

## 3. Agent: issue attribution on SDK requests

- [x] 3.1 Add an inline `ExtensionFactory` that registers a `before_provider_headers` handler adding `X-Issue-Number: <issue number>`, and wire it through `DefaultResourceLoader({ extensionFactories })` into session creation for the propose, apply, and archive workflows. Verify: `npm run typecheck`, `npm run lint`, and `npm test` all pass with the existing suite green.

## 4. Integration verification

- [x] 4.1 Run the full verification suite and builds: `make proxy-test`, `make proxy-build`, `npm run typecheck`, `npm run lint`, `npm test`. Verify: every command exits successfully.

## Workflow follow-up

- Commit each task on branch `proxy-issue-useragent-slog` and push after each commit (resume-safe per project config).
- Archive the change after maintainer review is satisfied.

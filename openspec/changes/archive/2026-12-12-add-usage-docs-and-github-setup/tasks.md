# Tasks

Each task is commit-ready and pushable (one conventional commit per task), per repo conventions.

## 1. Agent entrypoint wiring

- [x] 1.1 Extract a pure env-config loader (e.g. `loadConfigFromEnv(env)` returning `AgentConfig`, throwing a clear error on missing `REPO_URL`/`MAINTAINERS`) and wire `src/index.ts` to load config then `createAgent(config).run()`. Verify: `npm run typecheck && npm run lint` pass.
- [x] 1.2 Add unit tests for the config loader: missing required var produces a clear error; valid env yields correct `AgentConfig` (`MAINTAINERS` split on comma, `POLL_INTERVAL` parsed to a number, factory defaults applied). Verify: `npm test` passes including the new tests.

## 2. Docker / env run-path fixes

- [x] 2.1 Fix `docker-compose.yml` proxy build context from `./proxy-go` to `./proxy`. Verify: `docker compose config` parses and references the existing `proxy/` directory.
- [x] 2.2 Align `.env.example` with the variables the proxy and compose actually read (`REPO_URL`, `MAINTAINERS`, `POLL_INTERVAL`, `PROXY_URL`, `LLM_API_KEY`, `LLM_API_URL`, `GITHUB_TOKEN`). Verify: `.env.example` matches `docker-compose.yml` + `proxy/main.go` env usage.
- [x] 2.3 Add `git` and `gh` to the agent `Dockerfile` via `apk add` with a build arg (`ARG PACKAGES="git gh"`); `gh` requires the GitHub CLI repo or binary install. Verify: `docker build` succeeds and `git --version` / `gh --version` run inside the image.

## 3. Usage documentation

- [x] 3.1 Install `docsify-cli` as a dev dependency and add `npm run docs` script (`docsify serve docs`). Verify: `npm run docs` starts a local server serving the `docs/` folder.
- [x] 3.2 Add `docs/_sidebar.md` with navigation links (usage, architecture, etc.). Verify: sidebar appears when running `npm run docs`.
- [x] 3.3 Write `docs/usage.md`: prerequisites, env configuration table, GitHub access setup (fine-grained PAT vs GitHub App, required Contents/Issues/Pull-requests permissions, the `agent:propose`/`agent:apply`/`agent:archive` labels, the `MAINTAINERS` allowlist), running locally, running with Docker Compose, and troubleshooting. Verify: file exists and every documented command and env var matches the fixed code/config.
- [x] 3.4 Update `README.md`: correct the project-structure tree (`proxy/`, not `proxy-go/`), align the configuration section with `.env.example`, and link to `docs/usage.md`. Verify: README structure matches actual directories and the docs link resolves.

## 4. Integration verification

- [x] 4.1 Run the full check suite and confirm green. Verify: `npm run lint && npm run typecheck && npm test` and `make proxy-test` all exit 0.

## Workflow follow-up

- Review the change, then archive it once satisfied (`skip_specs: true`, so no spec sync is required).
- Verify the archived result.

# Design

## Context

See proposal.md — Why. Current state that shapes the approach:

- `src/agent.ts` is fully implemented and exports a `createAgent(config?)` factory (`src/agent.ts:498`) with defaults: `repoPath: process.cwd()`, `sessionsDir: ".pi/sessions"`, `pollIntervalMs: 60_000`, `proxyUrl: "http://proxy:8080"`. It consumes `AgentConfig` (`src/config.ts`) and shells out to `gh`/`git` via `execSync`.
- `src/index.ts` is a 4-line stub that prints a TODO. It is the `CMD` in `Dockerfile` and the target of `npm start`.
- `docker-compose.yml:25` sets the proxy build context to `./proxy-go`; the real directory is `proxy/`.
- `.env.example` lists `ANTHROPIC_API_KEY`/`OPENAI_API_KEY`; the proxy (`proxy/main.go`) actually reads `LLM_API_KEY`, `LLM_API_URL`, `GITHUB_TOKEN`, `PROXY_PORT`.
- The `deployment` capability (delta in the unarchived `pi-sdk-integration` change) already requires env-var configuration, startup failure on missing config, and `docker-compose up` starting both services. No main specs exist yet (`openspec list --specs` is empty).

## Goals / Non-Goals

**Goals:**
- Make the documented run paths actually work (entrypoint, compose proxy path, env example).
- Produce a single usage guide that explains configuration and GitHub user/app setup, grounded in agent-workflow research.
- Keep the fixes minimal and aligned with the existing `deployment` spec — no new requirements.

**Non-Goals:**
- No change to `src/agent.ts` polling/workflow logic.
- No new auth method (GitHub App support in code); docs only describe PAT/App setup for the existing `GITHUB_TOKEN`.
- No webhook triggering, multi-repo, or dependency additions.

## Decisions

### 1. Wire the entrypoint through the existing `createAgent` factory
`src/index.ts` will: parse `process.env` into a `Partial<AgentConfig>`, validate required values, call `createAgent(...)`, then `await agent.run()`. Reusing the factory avoids duplicating its defaults and keeps the change small.
- **Alternatives considered:** hand-building `AgentConfig` (rejected — duplicates factory defaults); CLI-arg configuration (rejected — the `deployment` spec mandates env vars).

### 2. Required vs optional environment variables
- **Required (fail fast with a clear message, per the `deployment` spec):** `REPO_URL`, `MAINTAINERS` (comma-separated → `string[]`). These have no meaningful defaults.
- **Optional (factory defaults apply):** `POLL_INTERVAL` (→ `pollIntervalMs`, default 60000), `PROXY_URL` (default `http://proxy:8080`).
- `repoPath`/`sessionsDir` stay at factory defaults; this matches exactly the four env vars `docker-compose.yml` passes to the agent container.
- **Rationale:** minimal surface, matches the compose contract and the spec's "missing required config fails startup" scenario.

### 3. GitHub access guidance: fine-grained PAT for quickstart, GitHub App for production
Research of agent workflows (Claude Code GitHub Action; GitHub "About creating GitHub Apps") yields:
- **Permissions the agent needs:** Contents (read/write — push commits/branches), Issues (read/write — list/comment), Pull requests (read/write — create/mark-ready). These mirror the Claude app's core set and the agent's `gh` operations.
- **Identity model:** the agent acts as the token's identity via `GITHUB_TOKEN` (injected by the proxy). The `MAINTAINERS` allowlist gates who may trigger workflows — analogous to Claude's write-access + human-actor checks.
- **Recommendation:** document a fine-grained PAT as the quick path (works with the current `GITHUB_TOKEN`), and a GitHub App (short-lived installation token, narrow permissions, acts on its own behalf) as the production path GitHub recommends for agents.
- **Labels to create:** `agent:propose`, `agent:apply`, `agent:archive`.

### 4. Documentation structure: one `docs/usage.md`, README as the entry point, docsify for serving
Add `docs/usage.md` with sections: Prerequisites, Configuration (env table), GitHub access setup (Decision 3), Labels, Running locally, Running with Docker Compose, Troubleshooting. Update `README.md` to fix the project-structure tree (`proxy/`), align the config section with real env vars, and link to `docs/usage.md`.

Add docsify for structured local doc serving:
- Install `docsify-cli` as a dev dependency.
- Add `docs/_sidebar.md` for navigation (links to usage, architecture, etc.).
- Add `npm run docs` script: `docsify serve docs`.
- Zero build step — docsify serves markdown directly with live reload.

- **Alternatives considered:** MkDocs (rejected — adds Python dependency); VitePress (rejected — heavier than docsify for this use case); splitting into `setup.md` + `github-setup.md` (deferred — one discoverable guide is easier to follow; can split later if it grows).

### 5. `skip_specs: true`
This change is documentation plus implementation alignment with the existing `deployment` spec. The fixes implement behavior `deployment` already requires; no requirement is added or changed, so no spec delta is authored (per schema guidance against inventing requirements).

### 6. Agent image installs `git` + `gh` via `apk add` with a build arg
The agent shells out to `gh` and `git`, so the `Dockerfile` must provide them. The package list is exposed as a build arg (`ARG PACKAGES="git gh"`) passed to `apk add`, so additional packages can be supplied at build time without editing the Dockerfile. `gh` (GitHub CLI) requires the GitHub CLI repository or binary install (not in Alpine's default repos), so the build adds that repo or downloads the binary.

## Risks / Trade-offs

- **[Agent image lacks `gh`/`git`]** The agent shells out to `gh` and `git`, but `Dockerfile` is `node:24-alpine` and installs neither, so the Docker run path may still fail at runtime. → Mitigation: Decision 6 adds `git` + `gh` via `apk add` with a build arg. Local (`npm start`) requires `gh`/`git` on the host and is documented as a prerequisite.
- **[PAT scope risk]** A fine-grained PAT with Contents/Issues/PR write is broad and long-lived. → Mitigation: docs recommend a GitHub App for production and least-privilege scopes for the PAT path.
- **[Doc drift]** Docs can diverge from code again. → Mitigation: keep the env table in one place (`docs/usage.md`) and have README link to it rather than duplicate.

## Migration Plan

No data migration. Work happens on branch `add-usage-docs-and-github-setup` with resume-safe commits (one per fix/doc section), per repo conventions. Rollback = revert the branch's commits; no state to unwind.

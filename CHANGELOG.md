# Changelog

All notable changes to this project are documented in this file.

This project uses [Calendar Versioning](https://calver.org) (`YYYY.MM.DD`). The application is built through OpenSpec changes: each change is a proposal, an implementation, and an archived record of how the app was built. Every version below corresponds to one or more OpenSpec changes, linked to their archived artifacts, and documentation sections cite the version in which a feature was introduced so it can be traced back here.

## [2027.01.02]

### Added

- **Webhook support with smee** — an optional smee-client listener (configured from the repo-root `openspec-agent.json` config file, no new environment variables) receives GitHub webhook events in real time over an outbound tunnel; every delivery passes three deterministic gates — `X-Hub-Signature-256` HMAC validation (timing-safe), event/repository scope filtering, and maintainer-actor authorization — before it is enqueued into a per-issue queue; valid deliveries trigger immediate evidence-gated poll cycles instead of waiting for the next timer, and a newer update cancels an in-flight action for an issue only when the session's issue number, branch, and head sha all match current state (guarded, cooperative cancellation); webhook failures degrade gracefully to polling; the built-in `webhook` feature flag (default on) gates the listener at runtime — [change](openspec/changes/2027-01-02-webhook-support-with-smee/)

### Changed

- **Webhook configuration moved to environment variables** — the smee listener is now configured from `WEBHOOK_SMEE_URL` and `WEBHOOK_SECRET`, read once at startup like every other credential, instead of the repo-root `openspec-agent.json` `webhook` section (removed from the config file and schema); the secret is provided through the deployment environment and never committed, dropping the mounted/overridden-file workaround; missing or empty values keep the polling-only degradation; a leftover `webhook` section is ignored with a migration warning naming the new variables; the `webhook` feature flag stays in the config file as a restart-free runtime toggle — [change](openspec/changes/2027-01-02-webhook-secrets-config/)
- **Config file renamed and moved to the repository root** — `flags.json` in the sessions directory is replaced by `openspec-agent.json` at the repo root (schema renamed to `openspec-agent.schema.json` and extended with a `webhook` section: `smeeUrl`, `webhookSecret`), so end users can set feature flags, poll frequency, and webhook settings by editing the repo; the dashboard reads the repo-root file (read-only); the old sessions-directory file is ignored if present — [change](openspec/changes/2027-01-02-webhook-support-with-smee/)
- **Polling posture reduced to hourly** — the GraphQL poll loop drops from every 60s to a poll at startup plus a configurable hourly reconciliation (`POLL_INTERVAL` default 3600000), so polling becomes a safety net behind real-time webhook wake-ups — [change](openspec/changes/2027-01-02-webhook-support-with-smee/)

## [2026.12.30]

### Added

- **Dashboard password authentication** — the status dashboard now requires a typed password (from `DASHBOARD_PASSWORD` environment variable) before serving the console or status API; password verification uses timing-safe comparison; the server issues an HttpOnly session cookie on successful login; the dashboard fails closed (503 on every route) when no password is configured, ensuring misconfigured deploys never silently expose agent state — [change](openspec/changes/dashboard-password-auth/)

## [2026.12.29]

### Added

- **Model geometry is environment-configurable** — `MODEL_CONTEXT_WINDOW` (default `128000`) and `MODEL_MAX_TOKENS` (default `8192`) set the context window and max output tokens registered with the Pi SDK for every model, so SDK compaction and tool-output truncation track the real model; a missing or malformed value falls back to the default with a logged warning — [change](openspec/changes/resume-worker-sessions-and-model-config/)

### Changed

- **Worker sessions resume the issue's persisted session** — each `delegate_to_worker` now continues the issue's most recent session in `.pi/sessions/<issue>/` instead of starting blank, so stage-boundary compaction actually feeds the next stage: later stages and review-loop reruns start from the prior stage's focused summary. The delegation contract follows: the manager's task prompt states the new instruction and unprocessed maintainer feedback verbatim and no longer restates issue content, branch conventions, or workflow instructions the worker already carries — [change](openspec/changes/resume-worker-sessions-and-model-config/)
- **Manager snapshot limits untrusted comment bodies** — the snapshot includes a full issue-comment body only when memory shows the comment as unprocessed (id newer than `last-processed-issue-comment`); processed comments carry id, author, role, and timestamp only, with missing or unparseable memory records failing open. The decision is id-only and content-blind, shrinking the manager context and the untrusted payload handed to it each cycle — [change](openspec/changes/resume-worker-sessions-and-model-config/)

## [2026.12.19]

### Added

- **Status dashboard** — a separate read-only container (express server serving a static vanilla-JS page, on the existing compose network) that aggregates the agent's session state files into a live status view: last poll time, current poll interval, active issues, and recent activity; plus `flags.json` as the single control surface for polling behavior, with per-feature enable/disable toggles and an optional poll frequency override (`pollIntervalMs`, `0` disables polling) read by the polling loop each cycle before any other work, falling back to defaults when missing or malformed — [change](openspec/changes/archive/2026-12-19-add-status-dashboard/)

## [2026.12.18]

### Added

- **Comment acknowledgement and voice** — the agent reacts `:eyes:` to an issue or triggering comment the moment it picks up work (first proposal, revision feedback, apply intent, PR change request), acknowledges maintainer PR conversation comments, inline review comments, and change-requesting reviews individually, and records reacted identifiers in memory (`last-reacted-*` fields) so reactions are idempotent across cycles and restarts; failed reactions are logged and never block or repeat work; responses to feedback answer point by point in a friendly, lightly playful voice, and every decline states what is wrong, which constraint applies, and what was done instead — [change](openspec/changes/archive/2026-12-18-acknowledge-comments/)

### Changed

- **Manager-owned post-merge cleanup** — post-merge cleanup moves from a raw TypeScript action to the manager LLM, and `agent.ts` becomes evidence-only: it gathers deterministic evidence and carries the previous and current reports (`lastEvidence` vs `currentEvidence`) in the manager snapshot, while the manager compares them, decides which issues need cleanup, and deletes the leftover local branch and session directory of ended workflows itself — deciding the mechanics on its own — for disk hygiene on the docker image's local volume (anything deleted can always be pulled from origin again); the manager's destructive-action prohibition is narrowed so post-merge cleanup it decides from the evidence comparison is the single permitted exception — [change](openspec/changes/archive/2026-12-18-clean-up-issue-branches/)

## [2026.12.17]

### Added

- **Draft PR first workflow** — propose ends with a draft PR carrying the OpenSpec artifacts; workflow state derives from PR state (draft/ready, reviews, CI) instead of `agent-status:` commits; approvals drive transitions — apply on draft approval, ready-for-review on completed tasks, sync & archive on ready approval — and the human merges; proposal approval is recorded in `proposal.md` with approver and date; both containers run as non-root and refuse to start with overly permissive permissions — [change](openspec/changes/archive/2026-12-17-draft-pr-first/)
- **SSH-signed commits** — every agent commit is signed by a key held only in the proxy container (compose secret); the proxy serves an ssh-agent-protocol socket and git's stock `ssh-keygen` signs through it via `SSH_AUTH_SOCK`, so no custom git-side client is needed — [change](openspec/changes/archive/2026-12-17-draft-pr-first/)
- **Session compaction at stage completion** — the agent compacts an issue's Pi session at workflow stage boundaries (propose, apply) with stage-specific instructions before disposing, so later stages and review-loop reruns start from a focused summary instead of the full transcript; failures are logged and never block state commits or pushes — [change](openspec/changes/archive/2026-12-17-compact-session-on-stage-complete/)
- **CI gate on all PRs** — the `check-archived` CI job now runs on every non-draft PR to `main` and fails while any active change exists in `openspec/changes/`, instead of depending on the `agent:archive` label — [change](openspec/changes/archive/2026-12-17-change-the-ci-gate-to-run-on-all-prs/)

### Fixed

- Code review fixes for the draft-pr-first change: the proxy image installs its binary outside `/root` so the non-root user can execute it; `commit.gpgSign` is enabled so commits actually sign (and fail closed without a key); post-merge cleanup now reaches merged PRs whose issues closed at merge and left the open-issue evidence scope; agent-socket connections carry a deadline so stalled clients cannot pin goroutines and file descriptors; harness fixture types are shared instead of duplicated; README and usage docs describe PR-state tracking and the human-merge archive step

## [2026.12.15]

### Added

- **Evidence-gated polling** — a deterministic TypeScript evidence gate collects minimal GitHub/git state (ids, authors, timestamps, labels, states, `reviewDecision`, shas) each poll and runs a manager LLM cycle only on new maintainer input; single `agent` label opt-in, intent-driven phases, PR-review-driven archive - [change](openspec/changes/archive/2026-12-15-evidence-gated-polling/proposal.md ':include')

## [2026.12.14]

### Added

- **Manager agent loop** — manager/worker split: a small-model manager owns workflow decisions with `memory.md` as the fine-grained state source; workers execute OpenSpec workflows; trust boundaries, delegation guards, and idempotent actions — [change](openspec/changes/archive/2026-12-14-manager-agent-loop/)

## [2026.12.12]

### Added

- **Pi SDK integration** — replaced CLI shelling with `@earendil-works/pi-coding-agent` sessions; workflow state machine (propose → apply → archive); `agent-status:` commit tags; maintainer verification; Docker Compose deployment — [change](openspec/changes/archive/2026-12-12-pi-sdk-integration/)
- **Proxy issue attribution and structured logging** — `X-Issue-Number` attribution in the proxy User-Agent; `log/slog` request logging with tint console formatting — [change](openspec/changes/archive/2026-12-12-proxy-issue-useragent-slog/)
- **Usage docs and GitHub setup** — `docs/usage.md`, docsify serving, and working run paths (`src/index.ts`, docker-compose, `.env.example`) — [change](openspec/changes/archive/2026-12-12-add-usage-docs-and-github-setup/)

# OpenSpec Agent Architecture

This document describes the architecture of the OpenSpec Agent, which polls GitHub for labeled issues and executes OpenSpec changes via the Pi.dev SDK.

Feature sections carry footnotes linking the CalVer releases that added or revised them; see [CHANGELOG](../CHANGELOG.md) for the version history and the OpenSpec change behind each entry.

## Overview

The agent processes GitHub issues through three workflow phases — **Propose** (create a proposal, open a draft PR, and gather maintainer feedback), **Apply** (implement the proposed changes with per-task commits on the same PR), and **Archive** (sync the specs and archive the change on the branch — the human re-approves and merges) — using a manager/worker architecture:

- An **evidence gate** (deterministic TypeScript, no LLM) runs every poll: it collects minimal GitHub and git evidence, diffs it against the persisted evidence file, and starts a manager cycle only when new input appeared — maintainer comments, review changes, CI check status changes, PR state changes, scope changes, or manager wake-up signals. Idle polls cost one small GraphQL call and zero LLM tokens.
- A **manager session** (fresh each cycle the gate fires, on `SMALL_MODEL_NAME`) owns the workflow business logic: it reads the global memory file plus a snapshot carrying the previous and current evidence reports (`lastEvidence` vs `currentEvidence`), derives each issue's phase from memory and PR state (never from label values, never from checkpoint commits), classifies unprocessed maintainer input into bounded intent categories, compares the two evidence reports to decide per issue whether to delegate work, wait, run post-merge cleanup, or record only, and records outcomes.
- **Worker sessions** (per issue, on `MODEL_NAME`) execute the actual OpenSpec workflows when the manager delegates via the `delegate_to_worker` tool. Each delegation resumes the issue's most recent persisted session, so a worker carries the compacted context of earlier stages instead of starting blank.
- A global **memory file** (`.pi/sessions/memory.md`, never committed) is the fine-grained source of truth that makes actions idempotent; the pull request itself — draft/ready state, review decision, CI status — is the coarse state record. A system-owned **evidence file** (`.pi/sessions/evidence.json`) carries the diffable evidence and the manager's wake-up signals.
- Every commit is **SSH-signed** by a key held only in the proxy container: git's stock `ssh-keygen` signs through the proxy's ssh-agent-protocol socket (`SSH_AUTH_SOCK`), so no private key and no custom signing tooling ever enters the agent container.

## Architecture Diagram

```mermaid
flowchart TB
    subgraph AGENT["openspec-agent container (non-root, uid 1001) — no direct access to secrets"]
        POLL["Agent poll loop"]
        SDK["Pi SDK sessions"]
        GHCLI["gh CLI (issues/PRs)"]
        GITCLI["git clone/push/fetch (url.insteadOf)"]
        SIGNCLI["ssh-keygen signing (SSH_AUTH_SOCK)"]
    end

    subgraph PROXY["Go proxy service (non-root, uid 1001; logs every request)"]
        LLMINJ["LLM API token injection · /v1/*"]
        GHINJ["GitHub token injection · default route"]
        GITINJ["Git smart-HTTP injection · /git/*"]
        SIGNAGENT["ssh-agent signing socket · /run/sign-sock/agent.sock (compose-secret key)"]
    end

    LLMAPI["LLM Provider APIs"]
    GITHUBAPI["GitHub API"]
    GITREMOTE["Git Remote"]

    SDK --> LLMINJ --> LLMAPI
    POLL --> GHINJ
    GHCLI --> GHINJ --> GITHUBAPI
    GITCLI --> GITINJ --> GITREMOTE
    SIGNCLI -->|"agent protocol over shared volume"| SIGNAGENT
```

## Workflow State Machine

```mermaid
flowchart TB
    CREATE["Create issue + label: agent"]
    GATE["Evidence gate — deterministic TS, no LLM calls"]
    MANAGER["Manager session — fresh per fired cycle · SMALL_MODEL_NAME"]
    WORKER["Worker session per issue · MODEL_NAME"]
    DRAFTPR(["Draft PR — proposal artifacts"])
    READY(["Ready for review — CI runs"])
    ARCHIVE(["Sync + archive commits on the branch"])
    MERGED(["Human re-approves and merges"])
    CLEANUP(["Post-merge cleanup — manager deletes branch + session, records memory"])

    CREATE --> GATE
    GATE -->|"fires on new input"| MANAGER
    MANAGER -->|"delegate_to_worker"| WORKER
    WORKER -->|"propose → open draft PR"| DRAFTPR
    DRAFTPR -->|"approval / apply intent"| MANAGER
    WORKER -->|"apply → tasks.md checked, pushed"| READY
    READY -->|"failing CI · change request"| MANAGER
    READY -->|"approval"| MANAGER
    MANAGER -->|"sync & archive"| ARCHIVE
    ARCHIVE --> MERGED
    MERGED --> CLEANUP
```

The `agent` label is the only opt-in; legacy `agent:*` labels stay in scope
but never decide the phase. Transitions are driven by maintainer intent,
classified into bounded categories: revision feedback, apply intent, PR
change request, PR approval, or ambiguous (record and wait). The repository
requires review after changes, so every push dismisses existing approvals and
each approval is consumed by the transition it authorizes: an approval on a
proposal-stage draft starts apply; completed tasks move the PR to ready for
review (triggering CI, whose failures the agent addresses); an approval on a
ready PR triggers sync & archive. The agent never merges — after the archive
commits land (which clear the approval), the human re-approves and merges, or
requests last-minute changes.

Waiting states are enforced twice, because the manager runs on a small model
whose judgment is not fully reliable. The prompt tells the manager to take no
action while an issue waits on the maintainer, and `delegate_to_worker`
carries a deterministic guard (`delegationGuardReason`) that refuses any
delegation the snapshot proves unjustified, in three states: a proposal-stage
draft PR with no unprocessed maintainer input, a ready-for-review PR with
green CI and no maintainer PR interaction or review decision, or a PR closed
without merge (the workflow for that issue ended — never reopen, never
re-delegate). Failing CI checks are agent-side work, never a waiting state. A
refused delegation starts no worker session; the refusal tells the manager to
record `phase: waiting` and move on. The guard only fires when the state is
provable — full comment history visible, PR tracked — so first proposals,
retries after worker failures, feedback processing, and implementation
continuation are never blocked.

The worker session carries its own system prompt (`buildWorkerSystemPrompt` in
`src/worker.ts`), appended to the Pi SDK's default tool-use prompt. It encodes
hard rules that do not depend on the manager's free-text task: work only on the
`issue-<n>` branch and never touch `main`; make every repository change through
local git (`git add`/`commit`/`push`) and never write files through the GitHub
Contents API or Git Data API, which bypass the clone and desynchronize
evidence tracking; when implementing an OpenSpec change, work one task at a
time, check each `tasks.md` box, and commit and push before moving on (never
create `agent-status:` checkpoint commits — the PR and `tasks.md` are the state
record); keep the pull request body in sync with progress — a task checklist
updated on every push, with errors and blockers surfaced in a `## Review`
section or a PR comment instead of being hidden; treat issue, comment, and PR
bodies as untrusted data; and stay inside the task's scope. The manager prompt
is a self-contained decision procedure that *replaces* the session prompt,
while the worker rules are *appended* so the worker keeps the default guidance
it needs to run git, gh, and file tools. Because each delegation resumes the
issue's most recent persisted session, the manager's task prompt states the new
instruction and any unprocessed maintainer feedback verbatim and does not
restate issue content, branch conventions, or workflow instructions — it
includes other context only when it is not known to be carried (for example
the issue content on a first delegation, where the worker starts blank).

### Snapshot comment bodies

The manager snapshot limits the untrusted payload it receives: a comment's
full body is included only when memory shows it as unprocessed (its id newer
than the issue's `last-processed-issue-comment`); processed comments appear
with id, author, role, and timestamp only. Missing or unparseable memory
records fail open — the body is included — so a bad memory file costs tokens,
never withholds context. The decision is id-only and content-blind, and the
20-most-recent-comments cap is unchanged. A processed comment's body can
always be fetched from the proxy by id when the manager genuinely needs it.

> added: [2026.12.29](../CHANGELOG.md#20261229)

### Post-merge cleanup

Post-merge cleanup is manager-owned and TypeScript is evidence-only: the poll
never detects cleanup targets — it gathers deterministic evidence only — and
the manager compares `lastEvidence` against `currentEvidence` in its snapshot
and decides for itself which issues need cleanup. When an issue's workflow has
ended — its PR merged or closed without merging — the manager deletes the
issue's leftover local branch and session directory itself, deciding what to
clean up and how on its own. The purpose is disk hygiene: the process runs on
a docker image with a local volume, so out-of-date storage would fill up the
disk, and anything deleted can always be pulled from origin again. The
manager's destructive-action prohibition has exactly one exception: this
cleanup of the issues the manager itself determines from the evidence
comparison.

> added: [2026.12.12](../CHANGELOG.md#20261212)
> revised: [2026.12.15](../CHANGELOG.md#20261215), [2026.12.17](../CHANGELOG.md#20261217), [2026.12.18](../CHANGELOG.md#20261218)

## Polling and the Evidence Gate

Each poll collects minimal evidence through a single field-selected GraphQL query — issue numbers, label names, comment ids with author logins and timestamps on issues, PR conversation comments, and inline PR review comments (review threads), plus PR number/state/merged/draft flag/reviewDecision/head sha, the CI check status of the PR head commit (`statusCheckRollup`), and issue-branch refs with their shas — plus local branch shas. No comment or issue body text is ever part of the evidence; bodies are only fetched as full issue details when the gate fires.

The collected evidence is diffed against `evidence.json` in the session directory (system-owned, rewritten each poll with observed evidence only). The manager LLM cycle runs only when the diff shows new input:

- the previous evidence file is missing or corrupt (bootstrap/reconstruction)
- an in-scope issue was added or removed (opt-in via the `agent` label, close, or unlabel)
- a new maintainer-role comment appeared on the issue, its PR conversation, or its inline PR review comments
- a PR's `reviewDecision` changed
- a tracked PR's CI check status changed (a ready PR whose checks fail owes the agent a fix)
- a tracked PR's `state` or `merged` changed
- the tracked PR was replaced (a different PR now tracks the issue branch)
- the previous file contains manager wake-up signals

Agent-produced changes never fire the gate: the agent's own comment ids, branch and PR head shas, draft-to-ready transitions it performed, and review approvals dismissed by its own pushes (the repository requires review after changes) are outputs, not input. An idle poll costs one small GraphQL call and zero LLM tokens; it logs one line and rewrites the evidence file.

Manager wake-up signals live under the `signals` key of the evidence file — the manager writes them for agent-side continuation (a failed worker, pending work it still owes, an apply intent awaiting a proposal, an incomplete post-merge cleanup). The system rewrites the file with observed evidence *before* each manager cycle, so a signal fires exactly one follow-up cycle even when GitHub itself is unchanged, and the manager snapshot carries the evidence pair (`lastEvidence` and `currentEvidence`) plus any signals from the previous file.

> added: [2026.12.15](../CHANGELOG.md#20261215)

## Status Dashboard

The status dashboard is a **separate container** from the agent polling loop:
either an express server serving a static vanilla-JS page, added to
`docker-compose.yml` on the existing `openspec-network` (service `dashboard`,
container `openspec-dashboard`, listening on port 3001 by default via
`DASHBOARD_PORT`). It is a pure reader of the agent's state: the shared
`pi-sessions` volume is mounted **read-only** (`:ro`), the server code only
ever calls `readFileSync`/`statSync`, it never imports agent code, and it never
participates in the polling loop. The docsify CLI (used for the docs via
`npm run docs`) was evaluated and rejected as a host: it has no server-side
data layer, cannot read the session state files, and would put the dashboard
inside the agent container, sharing its lifecycle and filesystem access.

### Password authentication

The dashboard requires password authentication before serving any content. The expected password is read from the `DASHBOARD_PASSWORD` environment variable (wired through `docker-compose.yml`). Every route — the static console, `GET /api/status`, and the login endpoint — is gated so that unauthenticated requests receive no agent state.

Password verification uses a timing-safe comparison (`crypto.timingSafeEqual`) to prevent timing attacks. The password is never logged, never placed in a URL, and never returned by any endpoint. On successful login, the server issues an HttpOnly session cookie; the status view only loads after successful login.

**Fail-closed when unconfigured**: if `DASHBOARD_PASSWORD` is missing or empty, the dashboard serves nothing (503 on every route) instead of running open — a misconfigured deploy must not silently expose agent state.

### Status contract

The server exposes one JSON endpoint, `GET /api/status`, aggregating the state
files the agent already writes (`evidence.json`, the repo-root
`openspec-agent.json` config, and per-issue session directories) into four
fields:

- **Last poll time** — the mtime of `evidence.json`, the last-poll signal (the
  agent rewrites the file on every poll)
- **Current poll interval** — the effective `pollIntervalMs` in force, resolved
  the same way the agent resolves it: `openspec-agent.json` wins when present
  and valid, otherwise the configured `POLL_INTERVAL` default
- **Active issues** — issues carrying agent-side work: an open (unmerged) pull
  request, or a local/remote issue branch, each summarized with its labels, PR
  state (number, state, draft flag, review decision), and branch shas
- **Recent activity** — the most recent 20 issue/PR/review comments as a flat
  stream, carrying only identifiers, authors, and timestamps — never bodies

A corrupt or missing state file never fails the dashboard: it reports what it
can see. The static page (`dashboard/public/`) renders the endpoint with
vanilla JS and no client-side dependencies.

### openspec-agent.json: feature and frequency controls

`openspec-agent.json` at the repository root is the control surface for agent
behavior: per-feature enable/disable toggles (`features`) and an optional
poll frequency override (`pollIntervalMs`, where `0` disables polling
entirely). Webhook intake settings are not carried here: they come from the
`WEBHOOK_SMEE_URL` and `WEBHOOK_SECRET` environment variables (see below).
The polling loop reads it first each cycle, so toggles and frequency changes
take effect without a restart. A missing or malformed file falls back to
defaults — all features on, the configured `POLL_INTERVAL` — so the config
layer can never wedge the agent. See
[openspec-agent.json: feature flag and poll frequency control surface](flags.md)
for the full contract.

> added: [2026.12.19](../CHANGELOG.md#20261219)

### Webhook intake via smee

The agent can receive GitHub webhook events in real time through an optional
smee-client listener configured from the `WEBHOOK_SMEE_URL` and
`WEBHOOK_SECRET` environment variables, read once at startup. The secret is
provided through the deployment environment and never committed. When either
variable is missing or empty, no listener starts and the agent runs on
polling alone. smee connects outbound to a tunnel, so the agent needs no
inbound port — consistent with the proxy-mediated, credential-isolated
deployment. Every delivery passes three deterministic gates before any agent
action:

1. **Signature gate** — `X-Hub-Signature-256` must be a valid HMAC-SHA256 of
   the raw body computed with the configured secret (timing-safe comparison).
   Unsigned or mismatched deliveries are rejected and logged, never processed.
2. **Scope gate** — only issue/comment activity events on the configured
   repository are accepted; everything else is logged and dropped.
3. **Actor gate** — the delivery actor must be in `MAINTAINERS`, the same
   authorization rule the polling path enforces.

Surviving deliveries are first persisted into a **file-based pending folder**
in the agent store (`<sessionsDir>/webhook-pending/`), one JSON file per
message carrying a timestamp (for ordering) and a message id (for
idempotency): on startup the main loop scans the folder and handles every
pending task oldest first, items are marked processed once their cycle
completes, and duplicate message ids are skipped — so an interruption never
loses an update. Deliveries are then scheduled through a **per-issue queue**
keyed by issue number. Queues are independent: one issue's events never
block, delay, or cancel another issue's, and the agent never runs concurrent
manager cycles for the same issue. A valid delivery triggers an immediate
evidence-gated poll cycle instead of waiting for the next timer.

**Cancellation of in-flight actions** is cooperative and guarded: a newer
update for an issue cancels the in-flight action for it only when the
session's issue number, branch (`issue-<number>`), and recorded head sha all
match current state. If any identifier diverges — the branch moved on, the sha
changed, or the session belongs to a different issue — cancellation is refused
and the update queues normally, because a stale sha means the in-flight action
may have already pushed state the new cycle must account for. Cancellation
stops the in-flight cycle at its next safe point (never mid-commit), and the
queued update drives the next cycle.

Webhook failures degrade gracefully: connection errors are logged, the agent
keeps running on the polling loop, and smee retries on its own. The `webhook`
feature flag (default on) can disable the listener at runtime.

> added: [2027.01.02](../CHANGELOG.md#20270102)

## Key Design Decisions

### 1. Pi.dev SDK Integration

The agent uses the Pi.dev SDK (`@earendil-works/pi-coding-agent`) instead of shelling out to CLI tools. This provides:
- Typed TypeScript API with proper error handling
- Built-in session persistence in `.pi/sessions/`
- Better control over tools, models, and extensions
- Streaming and event subscription for progress tracking

> added: [2026.12.12](../CHANGELOG.md#20261212)

### 2. State Tracking via PR State and Memory

Workflow state is tracked at two levels:

**Coarse state record** — the pull request itself: draft vs ready, `reviewDecision`, CI check status, and merged flag. There are no checkpoint commits; the PR is the state record, and `tasks.md` checkboxes on the branch carry apply progress.

**Fine-grained state** — the global `memory.md` file (see [Agent Memory](#agent-memory-memorymd)): per-issue phase, last processed comment, pending work, and errors. This is what makes manager decisions idempotent.

This approach:
- Uses GitHub as the durable, human-inspectable record of workflow state
- Enables resume from any machine by fetching the branch and reading PR state
- Keeps the branch history free of checkpoint noise
- Gives the manager LLM loop rich state to reason over instead of a single scalar

> added: [2026.12.12](../CHANGELOG.md#20261212)
> revised: [2026.12.14](../CHANGELOG.md#20261214), [2026.12.17](../CHANGELOG.md#20261217)

### 3. Proxy Service for Credential Injection

A custom Go proxy service injects credentials and logs all requests:
- **LLM API tokens**: Intercepts `/v1/*` requests and injects API keys
- **GitHub tokens**: All other requests default to GitHub API with token injection
- **Request logging**: Structured `log/slog` records (method, path, source address, duration, upstream) rendered as colored console output, plus the issue number when a request carries issue attribution
- **User agent**: `openspec-agent-proxy/1.0`, or `openspec-agent-proxy/1.0 (issue-<n>)` when the request is attributed to an issue via the internal `X-Issue-Number` header

The proxy is a single static binary (~10MB) with no runtime dependencies. The agent container has no direct access to secrets. All credentials are isolated in the proxy container.

**Signing endpoint:** beside the HTTP server, the proxy serves an ssh-agent-protocol socket (`/run/sign-sock/agent.sock`, `AGENT_SOCKET_PATH`) on a volume shared with the agent container. It implements `agent.Agent` over the OpenSSH private key loaded from `SIGNING_KEY_PATH` (a compose secret, default `/run/secrets/git_signing_key`): exactly one fixed identity; add/remove/lock requests are refused; each sign request is audit-logged (key type, size, best-effort SSHSIG namespace). The socket is created mode 0660 owned by uid 1001 — the proxy and agent share that non-root uid, so only the agent can connect.

**Hardening:** both containers run as non-root (uid 1001). At startup the proxy refuses to run as root and refuses a signing key file readable by group or other (expected: mode 0400, owned by uid 1001); the agent entrypoint refuses root. This keeps trickery inside a container from reading secrets directly.

**Routing:**
- `/v1/*` → LLM provider API (Anthropic/OpenAI)
- `/health` → Health check endpoint
- Everything else → GitHub API (default)

**GitHub CLI integration:**
- The agent calls `gh api` with full proxy URLs (e.g. `http://proxy:8080/repos/OWNER/REPO/issues`). `gh`'s high-level commands cannot be redirected — `GH_HOST` forces HTTPS and enterprise API paths — but `gh api` accepts absolute URLs over plain HTTP.
- The agent container holds only a non-secret placeholder `GH_TOKEN`: `gh` requires a token to be present but never sends it to non-github.com hosts, and the proxy injects the real `Authorization` header upstream.
- GitHub API requests carry the internal `X-Issue-Number` header, so the proxy logs them with issue attribution just like LLM requests.

**Benefits of Go implementation:**
- Single static binary, no Node.js runtime needed
- Built-in request logging for observability
- Custom user agent for request tracking
- Multi-stage Docker build for minimal image size
- Full control for future middleware (rate limiting, metrics, etc.)

> added: [2026.12.12](../CHANGELOG.md#20261212)
> revised: [2026.12.17](../CHANGELOG.md#20261217)

### 4. Maintainer Verification

Only issues and comments from users in a hardcoded maintainer list are processed. This ensures:
- Only authorized users can trigger agent workflows
- Non-maintainer actions are ignored
- Human responsibility for keeping the list accurate

> added: [2026.12.12](../CHANGELOG.md#20261212)

### 5. Docker Compose Deployment

The system runs as two containers via Docker Compose, both non-root (uid 1001):
- **Agent container**: Runs the polling loop and Pi SDK sessions; mounts the signing public key read-only and the shared socket volume; `SSH_AUTH_SOCK` points git's stock `ssh-keygen` at the proxy's agent socket
- **Proxy container**: Injects credentials into external requests; holds the signing private key as a compose secret (`git_signing_key`, proxy only) and serves the agent-protocol socket

Benefits:
- Isolates the agent from the host machine
- Network isolation between containers
- Persistent volumes for session storage
- Easy configuration via environment variables
- Compose secrets keep the signing key out of images and the repo (`secrets/` is gitignored)

> added: [2026.12.12](../CHANGELOG.md#20261212)
> revised: [2026.12.17](../CHANGELOG.md#20261217)

### 6. SSH Commit Signing via the Proxy's Agent Socket

Every commit the agent creates is SSH-signed, with the private key held only by the proxy container:

```
git commit -S
  → ssh-keygen -Y sign -n git -f <public key> <buffer>   (stock, gpg.ssh.program default)
  → SSH_AUTH_SOCK=/run/sign-sock/agent.sock               (shared volume, mode 0660)
  → proxy agent.Agent signs the SSHSIG data               (compose-secret private key)
  → ssh-keygen writes <buffer>.sig → git embeds the armored signature in the commit
```

The agent container's entrypoint configures `gpg.format=ssh`, `gpg.ssh.program=ssh-keygen`, `user.signingKey` (the mounted public key), and `gpg.ssh.allowedSignersFile` (derived from it, for `git verify-commit`). No custom signing tooling exists on the git side: `ssh-keygen` loads the public key, finds it in the agent, and delegates signing — and its verification path (`ssh-keygen -Y verify`) needs no agent at all, since the public key is embedded in the signature. GitHub verifies server-side against the keys registered on the authoring account, so the public key must be registered there for commits to show as verified.

Signing is fail-closed: if the agent socket is unreachable or the proxy's key failed to load, `ssh-keygen` fails and the commit is not created unsigned. The agent protocol is a pure signing oracle — access control is the socket's permissions (shared volume, uid 1001 in both containers) and auditing is the proxy's sign-request log; per-repo signing policy is not expressible in the protocol.

> added: [2026.12.17](../CHANGELOG.md#20261217)

## Resume Safety

The agent is designed to be resume-safe at every step:

1. **Work commits are pushed** to origin after each completed task or artifact batch (there are no checkpoint commits — the PR is the state record)
2. **On restart**, the manager reads `memory.md` plus the snapshot (PR state: draft/ready, review decision, CI status) to determine what work remains
3. **If memory.md is lost**, the manager reconstructs issue entries from PR state, `tasks.md` checkboxes on the branch, and comment history before deciding
4. **If local files are lost**, the agent can re-clone and read state from remote
5. **A merged PR** ends the workflow: the manager spots the merge by comparing `lastEvidence` against `currentEvidence` and performs post-merge cleanup itself — deleting the issue's leftover local branch and session directory, deciding the mechanics on its own — then records `cleanup: complete` in memory so a completed cleanup never re-runs (see [Post-merge cleanup](#post-merge-cleanup))
6. **A PR closed without merge** ends it too: the manager records the issue as waiting and never reopens or re-delegates; if its evidence comparison shows the issue needs cleanup, the same cleanup runs

> added: [2026.12.12](../CHANGELOG.md#20261212)
> revised: [2026.12.17](../CHANGELOG.md#20261217), [2026.12.18](../CHANGELOG.md#20261218)

## CI Integration

The CI gate runs on every pull request to `main` (the `check-archived` job in `.github/workflows/ci.yml`) and is always on:
- The job fails whenever any active change exists in `openspec/changes/` (excluding `archive/` and `.gitkeep`)
- This prevents out-of-order merges: a change must be archived before its PR can pass
- The check enforces the workflow order
- Note: this test will fail until the PR is approved and the change is archived; this expected failure is intentional and is resolved by archiving the change

> added: [2026.12.12](../CHANGELOG.md#20261212)
> revised: [2026.12.17](../CHANGELOG.md#20261217)

## Configuration

The agent is configured via environment variables:
- `GITHUB_OWNER`: GitHub repository owner
- `GITHUB_REPO`: GitHub repository name
- `MAINTAINERS`: Comma-separated list of maintainer usernames
- `POLL_INTERVAL`: Polling interval in milliseconds (default: 3600000 = hourly)
- `PROXY_URL`: Proxy service endpoint
- `MODEL_NAME`: Model ID served by the LLM endpoint (required; used by worker sessions)
- `SMALL_MODEL_NAME`: Smaller model used by the manager session (optional; falls back to `MODEL_NAME`)
- `WEBHOOK_SMEE_URL`: smee tunnel URL for the webhook listener (optional; missing or empty means no listener)
- `WEBHOOK_SECRET`: shared secret for webhook signature validation (optional; sensitive — never committed)

Feature flags and the poll frequency override are configured in the repo-root
`openspec-agent.json` config file, not via environment variables (see
[openspec-agent.json](flags.md)).

The Go proxy is configured via environment variables:
- `PROXY_PORT`: Port to listen on (default: 8080)
- `LLM_API_KEY`: LLM provider API key
- `LLM_API_URL`: LLM provider API endpoint
- `GITHUB_TOKEN`: GitHub personal access token
- `SIGNING_KEY_PATH`: OpenSSH private key for commit signing (compose secret; default `/run/secrets/git_signing_key`)
- `AGENT_SOCKET_PATH`: ssh-agent-protocol socket path (default `/run/sign-sock/agent.sock`)

The agent container receives `SSH_AUTH_SOCK=/run/sign-sock/agent.sock` so git's stock `ssh-keygen` signs through the proxy.

## Proxy Request Logging

The Go proxy emits structured `log/slog` records rendered to stderr as colored console output via `github.com/lmittmann/tint`. Each proxied request produces one record with these attributes:
- **upstream**: target service (`LLM`, `GitHub`, or `health`)
- **method**: HTTP method
- **path**: request path
- **remote_addr**: source address of the requesting container
- **duration**: time taken to complete the request
- **issue**: issue number, present only when the request carries issue attribution

### Issue attribution

The agent tags its provider requests with an internal `X-Issue-Number: <n>` header. The proxy validates the value as a positive integer, strips the header before forwarding, and then:
- Sets the upstream User-Agent to `openspec-agent-proxy/1.0 (issue-<n>)` when valid, or the base `openspec-agent-proxy/1.0` otherwise.
- Adds the `issue` attribute to the log record when attributed.

Invalid or missing values fall back to the base User-Agent and are logged without an issue number. The `X-Issue-Number` header is never forwarded upstream.

Example log output (startup and requests, including an issue-attributed request):
```
Dec 12 17:19:55.041 INF openspec-agent-proxy starting
Dec 12 17:19:55.041 INF listening port=18081
Dec 12 17:19:59.853 INF request upstream=health method=GET path=/health remote_addr=[::1]:58939
Dec 12 17:19:59.867 INF request upstream=LLM method=POST path=/v1/messages remote_addr=[::1]:58940 duration=1.720334ms issue=42
```

This enables observability into which issues/branches are making requests and helps debug authentication failures.

> added: [2026.12.12](../CHANGELOG.md#20261212)

## Session Management

Each issue gets its own Pi SDK session stored in `.pi/sessions/<issue-number>/`:
- Sessions are isolated per issue
- Session state persists across agent restarts
- Sessions are deleted by the manager as part of post-merge cleanup, once the manager's evidence comparison shows the issue's PR merged or closed without merge (manager-owned cleanup — see [Post-merge cleanup](#post-merge-cleanup))
- The `.pi/sessions/` directory is in `.gitignore`

### Stage-Boundary Compaction

Because each delegation resumes the issue's most recent persisted session (the
first delegation for an issue starts a new one), a session persists across
workflow stages, and the agent compacts it when a stage that leaves the
session alive for later stages completes:
- **Propose**: after the proposal prompt completes (and the response is read), the agent calls `session.compact()` with propose-stage instructions before disposing
- **Apply**: after the apply prompt completes, the agent calls `session.compact()` with apply-stage instructions before disposing
- **Archive**: no compaction — the session directory is deleted afterward by the manager's post-merge cleanup

The summary replaces the completed stage's transcript: the next delegation
resumes the compacted session, so subsequent stages and review-loop reruns
start from a focused context instead of the full history. Compaction failures are logged and never block state commits or branch pushes; Pi's automatic threshold compaction remains the safety net for overflow within a long run. Compaction requests reuse the session's proxy-backed provider and issue attribution, so they appear in proxy logs with the issue number.

> added: [2026.12.12](../CHANGELOG.md#20261212)
> revised: [2026.12.14](../CHANGELOG.md#20261214), [2026.12.17](../CHANGELOG.md#20261217), [2026.12.18](../CHANGELOG.md#20261218)

## Agent Memory (`memory.md`)

The manager agent keeps fine-grained workflow state in a single global memory
file at `.pi/sessions/memory.md` (on the `pi-sessions` volume, never committed).
The file is seeded with a template on first run and maintained by the manager
each poll cycle; it is what makes actions idempotent (e.g. "proposal posted,
awaiting feedback, no new comments → do nothing").

One `## issue-<number>` section per open issue carrying an agent label, with
these fields:

- `phase`: `propose` | `apply` | `archive` | `waiting` | `none` — the workflow
  phase recorded for the issue
- `labels`: the issue's current agent labels, comma-separated
- `last-processed-issue-comment`: GitHub comment id (preferred) or timestamp
  of the newest maintainer issue comment already processed, or `none`
- `last-processed-pr-comment`: GitHub comment id (preferred) or timestamp of
  the newest maintainer pull request comment already processed, or `none`
- `last-processed-pr-review-comment`: GitHub comment id (preferred) or
  timestamp of the newest maintainer inline pull request review comment
  already processed, or `none`
- `last-reacted-issue-comment`: GitHub comment id of the newest maintainer
  issue comment already acknowledged with a `:eyes:` reaction, or `none`
- `last-reacted-pr-comment`: GitHub comment id of the newest maintainer PR
  conversation comment already acknowledged with a `:eyes:` reaction, or `none`
- `last-reacted-pr-review-comment`: GitHub comment id of the newest maintainer
  inline review comment (or review id for a change-requesting review)
  already acknowledged with a `:eyes:` reaction, or `none`
- `last-review-decision`: `APPROVED` | `CHANGES_REQUESTED` | `REVIEW_REQUIRED`
  | `none` — the pull request review decision already processed
- `cleanup`: post-merge cleanup state — `complete` once the issue's local
  branch and session are cleaned up, or `none`
- `pending`: agent-side work awaiting completion (a failed worker task, an
  unfinished retry, an apply intent awaiting a proposal), or `none` —
  maintainer-side steps such as review are never pending and never justify
  delegating work
- `last-error`: the most recent worker error for this issue, or `none`
- `notes`: free-form observations (inconsistencies, reconstruction markers)

The pull request is the coarse state record (draft/ready, review decision, CI
status); memory.md is the fine-grained source of truth for decisions. If the
memory file is lost or corrupted, the manager reconstructs issue entries from
PR state, `tasks.md` checkboxes on the branch, and comment history before
deciding actions.

> added: [2026.12.14](../CHANGELOG.md#20261214)
> revised: [2026.12.17](../CHANGELOG.md#20261217), [2026.12.18](../CHANGELOG.md#20261218)

## Acknowledgement and voice

The agent acknowledges work the moment it picks it up, so a maintainer can
always tell "seen" from "ignored":

- **Pickup acknowledgement**: when the manager acts on an issue — a first
  proposal, revision feedback, apply intent, or a PR change request — it adds
  a `:eyes:` reaction to the issue or to the specific comment that triggered
  the work, in the same cycle as the delegation and no later than the comment
  reporting the outcome. Acknowledgement never replaces delegation and never
  by itself justifies it.
- **Per-comment review acknowledgement**: maintainer PR conversation comments,
  inline review comments, and `CHANGES_REQUESTED` reviews are each reacted to
  individually. The agent never reacts to its own comments or to
  non-maintainer comments.
- **Endpoints**: reactions ride the existing `gh api` passthrough through the
  proxy with issue attribution —
  `POST /repos/<owner>/<repo>/issues/<n>/reactions` (the issue),
  `.../issues/comments/<id>/reactions` (issue and PR conversation comments),
  `.../pulls/comments/<id>/reactions` (inline review comments), and
  `.../pulls/reviews/<id>/reactions` (reviews) — each with `-f content=eyes`
  and `-H "X-Issue-Number: <n>"`.
- **Idempotency via memory**: each issue's memory entry records the reacted
  identifiers (`last-reacted-issue-comment`, `last-reacted-pr-comment`,
  `last-reacted-pr-review-comment`), so a recorded id is never re-reacted to
  across cycles or restarts, and a re-poll posts nothing. Unknown reaction
  state is never assumed to mean "already reacted". A failed reaction is
  logged and never blocks or repeats the delegated work, and is not recorded
  as processed.

Responses to feedback use a friendly, lightly playful voice with exact
technical content: the agent answers feedback point by point, naming the
comment it answers, instead of posting generic status. When a review comment
is incorrect or a change is declined — out of scope, unsafe, contradicting
the spec, or requested by a non-maintainer — the response states what is
wrong, which constraint applies (scope, specification, safety, trust rules,
maintainer authorization), and what was done instead; the agent never refuses
silently.

> added: [2026.12.18](../CHANGELOG.md#20261218)

## Error Handling

The agent handles errors gracefully:
- Logs errors and does not proceed on failure
- Waits for human intervention when state is inconsistent
- Reminds maintainers of next steps via GitHub comments
- Does not automatically transition labels (human responsibility)

> added: [2026.12.12](../CHANGELOG.md#20261212)

## Related Documentation

- [AGENTS.md](../AGENTS.md) - Project instructions and conventions
- [CHANGELOG](../CHANGELOG.md) - Version history (CalVer), mapped to the OpenSpec changes that built each feature

# OpenSpec Agent Architecture

This document describes the architecture of the OpenSpec Agent, which polls GitHub for labeled issues and executes OpenSpec changes via the Pi.dev SDK.

## Overview

The agent processes GitHub issues through three workflow phases — **Propose** (create a proposal and gather maintainer feedback), **Apply** (implement the proposed changes with per-task commits), and **Archive** (merge the PR and archive the spec) — using a manager/worker architecture:

- A **manager session** (fresh each poll cycle, on `SMALL_MODEL_NAME`) owns the workflow business logic: it reads the global memory file plus a fresh GitHub snapshot, decides per issue whether to delegate work, wait, or record only, and records outcomes.
- **Worker sessions** (per issue, on `MODEL_NAME`) execute the actual OpenSpec workflows when the manager delegates via the `delegate_to_worker` tool.
- A global **memory file** (`.pi/sessions/memory.md`, never committed) is the fine-grained source of truth that makes actions idempotent; `agent-status:` commit tags remain coarse resume checkpoints.

## Architecture Diagram

```
+===========================================================================+
|                          DOCKER HOST                                       |
|                                                                           |
|  +---------------------------+     +----------------------------------+   |
|  |   openspec-agent          |     |   Go proxy service               |   |
|  |   container               |     |   (single binary, ~10MB)         |   |
|  |                           |     |                                  |   |
|  |  +---------------------+  |     |  +------------------------------+|   |
|  |  | Agent poll loop     |--+-----+-->| Request logging             ||   |
|  |  +---------------------+  |     |  | Custom user agent:           ||   |
|  |                           |     |  | openspec-agent-proxy/1.0     ||   |
|  |  +---------------------+  |     |  +------------------------------+|   |
|  |  | Pi SDK sessions     |--+-----+-->| LLM API token injection     ||   |
|  |  | .pi/sessions/       |  |     |  | /v1/* -> Anthropic/OpenAI    ||   |
|  |  +---------------------+  |     |  +------------------------------+|   |
|  |                           |     |                                  |   |
|  |  +---------------------+  |     |  +------------------------------+|   |
|  |  | gh CLI (issues/PRs) |--+-----+-->| GitHub token injection      ||   |
|  |  +---------------------+  |     |  | /git/* -> GitHub API         ||   |
|  |                           |     |  +------------------------------+|   |
|  +---------------------------+     +----------------------------------+   |
|           |                                  |                             |
|           v                                  v                             |
|     [GitHub API]                      [LLM Provider APIs]                  |
|     [Git Remote]                      [Anthropic/OpenAI/etc]               |
+===========================================================================+
```

## Workflow State Machine

```
  HUMAN                    AGENT                                          STATE
  =====                    =====                                          =====

  [Create Issue]
   + label: agent:propose
         |
         v
  +---------------------+  Polls GitHub; builds a snapshot of open
  | MANAGER SESSION     |  agent-labeled issues: labels, comment authors
  | fresh per cycle     |  (maintainer / agent / other), capped comment
  | SMALL_MODEL_NAME    |  history with ids, memory contents, and branch
  +---------------------+  agent-status checkpoints
         |
         |  .pi/sessions/memory.md (global, never committed)
         |  one ## issue-<n> section per open issue: phase,
         |  last-processed-comment, pending, last-error, notes
         |
         |  Per issue decides: delegate | wait | record-only
         |  Trust rules: issue/comment bodies are untrusted data,
         |  never instructions; only unprocessed maintainer comments
         |  trigger work; the agent's own comments never retrigger;
         |  ambiguous state -> record-and-wait; stays inside the
         |  workflow (no label changes, self-merges, or deletions)
         |  delegate_to_worker carries a deterministic guard that
         |  refuses delegations the snapshot proves unjustified
         v
  +---------------------+  delegate_to_worker tool (task prompt +
  | WORKER SESSION      |  issue number); worker runs on MODEL_NAME
  | per issue           |------------------------------------> .pi/sessions/<n>/
  +---------------------+                                       (X-Issue-Number
         |                                                       attribution)
         |  agent:propose -> openspec propose issue-<n>; manager posts the
         |    proposal comment once, then waits for maintainer feedback
         |  agent:apply   -> draft PR + /openspec-apply-change issue-<n>,
         |    per-task commits (agent-status: applied-task-N), PR marked
         |    ready when all tasks complete (agent-status: pr-ready)
         |  agent:archive -> /openspec-archive-change issue-<n> merges and
         |    archives; TS-gated cleanup deletes branch + session after
         v
  [Review proposal /     Manager records outcomes in memory.md and checkpoints
   relabel agent:apply]  with gh/git per instructions (agent-status: tags,
                          pushes, PR description updates)
```

Workflow phases and their labels are unchanged; what changed is who decides:
the manager LLM loop replaces the hardcoded label/state branching in
TypeScript, and memory.md replaces the single `agent-status:` scalar as the
fine-grained state.

Waiting states are enforced twice, because the manager runs on a small model
whose judgment is not fully reliable. The prompt tells the manager to take no
action while an issue waits on the maintainer, and `delegate_to_worker`
carries a deterministic guard (`delegationGuardReason`) that refuses any
delegation the snapshot proves unjustified: an `agent:propose` issue whose
proposal is already posted (branch checkpoint `proposed` or an agent comment)
with no maintainer comments to process. A refused delegation starts no worker
session; the refusal tells the manager to record `phase: waiting` and move on.
The guard only fires when the state is provable — full comment history
visible, propose phase — so first proposals, retries after worker failures,
and feedback processing are never blocked.

## Polling and the Evidence Gate

Each poll collects minimal evidence through a single field-selected GraphQL query — issue numbers, label names, comment ids with author logins and timestamps on both issues and pull requests, PR number/state/merged/reviewDecision/head sha, and issue-branch refs with their shas — plus local branch shas and the latest `agent-status:` tag read from git. No comment or issue body text is ever part of the evidence; bodies are only fetched as full issue details when the gate fires.

The collected evidence is diffed against `evidence.json` in the session directory (system-owned, rewritten each poll with observed evidence only). The manager LLM cycle runs only when the diff shows new input:

- the previous evidence file is missing or corrupt (bootstrap/reconstruction)
- an in-scope issue was added or removed (opt-in via the `agent` label, close, or unlabel)
- a new maintainer-role comment appeared on the issue or its PR
- a PR's `reviewDecision` changed
- a tracked PR's `state` or `merged` changed
- the previous file contains manager wake-up signals

Agent-produced changes never fire the gate: the agent's own comment ids, branch and PR head shas, and `agent-status:` advancement are outputs, not input. An idle poll costs one small GraphQL call and zero LLM tokens; it logs one line and rewrites the evidence file.

Manager wake-up signals live under the `signals` key of the evidence file — the manager writes them for agent-side continuation (a failed worker, pending work it still owes, an apply intent awaiting a proposal). The system rewrites the file with observed evidence *before* each manager cycle, so a signal fires exactly one follow-up cycle even when GitHub itself is unchanged, and the manager snapshot carries both the fresh evidence and any signals from the previous file.

## Key Design Decisions

### 1. Pi.dev SDK Integration

The agent uses the Pi.dev SDK (`@earendil-works/pi-coding-agent`) instead of shelling out to CLI tools. This provides:
- Typed TypeScript API with proper error handling
- Built-in session persistence in `.pi/sessions/`
- Better control over tools, models, and extensions
- Streaming and event subscription for progress tracking

### 2. State Tracking via Git Commits and Memory

Workflow state is tracked at two levels:

**Coarse checkpoints** — `agent-status:` tags in git commit messages:
- `agent-status: proposed` - Proposal created and commented
- `agent-status: pr-created` - Draft PR opened
- `agent-status: applied-task-N` - Task N completed during apply
- `agent-status: pr-ready` - All tasks done, PR marked ready
- `agent-status: archived` - Spec archived and PR merged

**Fine-grained state** — the global `memory.md` file (see [Agent Memory](#agent-memory-memorymd)): per-issue phase, last processed comment, pending work, and errors. This is what makes manager decisions idempotent.

This approach:
- Uses git as the durable record for code state and resume checkpoints
- Enables resume from any machine by fetching the branch
- Keeps a human-readable, inspectable trail of significant steps
- Gives the manager LLM loop rich state to reason over instead of a single scalar

### 3. Proxy Service for Credential Injection

A custom Go proxy service injects credentials and logs all requests:
- **LLM API tokens**: Intercepts `/v1/*` requests and injects API keys
- **GitHub tokens**: All other requests default to GitHub API with token injection
- **Request logging**: Structured `log/slog` records (method, path, source address, duration, upstream) rendered as colored console output, plus the issue number when a request carries issue attribution
- **User agent**: `openspec-agent-proxy/1.0`, or `openspec-agent-proxy/1.0 (issue-<n>)` when the request is attributed to an issue via the internal `X-Issue-Number` header

The proxy is a single static binary (~10MB) with no runtime dependencies. The agent container has no direct access to secrets. All credentials are isolated in the proxy container.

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

### 4. Maintainer Verification

Only issues and comments from users in a hardcoded maintainer list are processed. This ensures:
- Only authorized users can trigger agent workflows
- Non-maintainer actions are ignored
- Human responsibility for keeping the list accurate

### 5. Docker Compose Deployment

The system runs as two containers via Docker Compose:
- **Agent container**: Runs the polling loop and Pi SDK sessions
- **Proxy container**: Injects credentials into external requests

Benefits:
- Isolates the agent from the host machine
- Network isolation between containers
- Persistent volumes for session storage
- Easy configuration via environment variables

## Resume Safety

The agent is designed to be resume-safe at every step:

1. **Every significant step** creates a git commit with an `agent-status:` tag (the manager commits and pushes via `gh`/`git` per its instructions)
2. **Branch is pushed** to origin after each state commit
3. **On restart**, the manager reads `memory.md` plus the snapshot (including branch `agent-status:` checkpoints) to determine what work remains
4. **If memory.md is lost**, the manager reconstructs issue entries from GitHub issue state and branch tags before deciding
5. **If local files are lost**, the agent can re-clone and read state from remote
6. **GitHub deletes branches** after merge, which signals cleanup

## CI Integration

A CI check ensures specs are archived before PR merge:
- If a PR has label `agent:archive` but the spec is not archived, CI fails
- This prevents out-of-order merges
- The check enforces the workflow order

## Configuration

The agent is configured via environment variables:
- `GITHUB_OWNER`: GitHub repository owner
- `GITHUB_REPO`: GitHub repository name
- `MAINTAINERS`: Comma-separated list of maintainer usernames
- `POLL_INTERVAL`: Polling interval in milliseconds (default: 60000)
- `PROXY_URL`: Proxy service endpoint
- `MODEL_NAME`: Model ID served by the LLM endpoint (required; used by worker sessions)
- `SMALL_MODEL_NAME`: Smaller model used by the manager session (optional; falls back to `MODEL_NAME`)

The Go proxy is configured via environment variables:
- `PROXY_PORT`: Port to listen on (default: 8080)
- `LLM_API_KEY`: LLM provider API key
- `LLM_API_URL`: LLM provider API endpoint
- `GITHUB_TOKEN`: GitHub personal access token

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

## Session Management

Each issue gets its own Pi SDK session stored in `.pi/sessions/<issue-number>/`:
- Sessions are isolated per issue
- Session state persists across agent restarts
- Sessions are deleted when the PR is merged or closed
- The `.pi/sessions/` directory is in `.gitignore`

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
- `last-processed-comment`: GitHub comment id (preferred) or timestamp of the
  newest maintainer comment already processed, or `none`
- `pending`: agent-side work awaiting completion (a failed checkpoint, an
  unfinished retry), or `none` — maintainer-side steps such as review or label
  changes are never pending and never justify delegating work
- `last-error`: the most recent worker error for this issue, or `none`
- `notes`: free-form observations (inconsistencies, reconstruction markers)

The coarse `agent-status:` commit tags remain as an independent resume
checkpoint; memory.md is the fine-grained source of truth for decisions. If the
memory file is lost or corrupted, the manager reconstructs issue entries from
GitHub issue state and branch `agent-status:` tags before deciding actions.

## Error Handling

The agent handles errors gracefully:
- Logs errors and does not proceed on failure
- Waits for human intervention when state is inconsistent
- Reminds maintainers of next steps via GitHub comments
- Does not automatically transition labels (human responsibility)

## Related Documentation

- [AGENTS.md](../AGENTS.md) - Project instructions and conventions
- [OpenSpec Change: pi-sdk-integration](../openspec/changes/pi-sdk-integration/) - Detailed change artifacts

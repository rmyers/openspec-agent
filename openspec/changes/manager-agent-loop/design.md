# Design

## Context

See proposal.md — Why. Today `src/agent.ts` encodes workflow policy in TypeScript: `processIssue` branches on labels, `readState` parses a single `agent-status:` scalar from the last commit, and every poll of an `agent:propose` issue re-runs the proposal LLM call and re-posts the issue comment. Constraints from project context: resume-safe commits, session state in `.pi/sessions/` never committed, TypeScript strict mode, `SMALL_MODEL_NAME` already plumbed through `AgentConfig` but unused.

## Goals / Non-Goals

**Goals:**

- Move workflow policy (what to do per issue, when to act, when to stay silent) into an LLM manager loop.
- Make actions idempotent via a global `memory.md` shared state file.
- Shrink TypeScript to polling, GitHub fetching, and mechanism tools (sessions, delegation, commenting, checkpointing).
- Keep `agent-status:` commit tags as coarse resume checkpoints alongside memory.md.

**Non-Goals:**

- Parallel processing of multiple issues (manager still works one issue at a time per cycle).
- Proxy, CI, or label-transition changes.
- Committing memory.md to the repo.

## Decisions

### 1. Fresh manager session per poll cycle, state via memory.md

The manager is a Pi SDK session created fresh each poll cycle on `config.smallModelName ?? config.modelName`. It receives a snapshot (open agent-labeled issues with labels, authors, comment timestamps) and reads/writes `.pi/sessions/memory.md` with the SDK's file tools.

*Why:* A persistent manager session would accumulate unbounded context and make restart/resume ambiguous. memory.md is the designated handoff, so a fresh session is always resumable and cheap. Alternative considered: one long-lived manager session — rejected for context growth and crash-recovery complexity.

### 2. memory.md lives at `.pi/sessions/memory.md`, Markdown, per-issue sections

One `## issue-<n>` section per open issue with fields: phase, last processed comment (id/timestamp), pending work, last error, notes. TS seeds a template file if missing; the manager maintains it thereafter.

*Why:* On the existing `pi-sessions` volume (survives restarts, never committed — matches project rules). Markdown is LLM-native and human-inspectable; JSON was rejected because the manager LLM is the only consumer and reconstruction is best-effort. The file is reconstructible from GitHub state + branch `agent-status:` tags if lost (manager has repo cwd and can run git via SDK tools).

### 3. Delegation via a custom SDK tool, not TS orchestration

A Pi SDK extension registers a `delegate_to_worker` tool on the manager session. The tool implementation (TS) creates the per-issue worker session (`MODEL_NAME`, `.pi/sessions/<n>/`, issue-attribution extension), runs `session.prompt(taskPrompt)` synchronously, and returns the final assistant text or the error string.

*Why:* The user's requirement is that the manager calls the main agent; a tool keeps the decision inside the LLM loop while TS remains pure mechanism. Alternative considered: TS runs the worker after reading the manager's decision — rejected because it re-inserts TS between manager and worker and re-creates the hardcoded-branching problem.

### 4. The manager acts through general-purpose tools; policy lives in the prompt

The manager session gets the SDK's built-in tools (`read`, `bash`, `edit`, `write`) plus the `delegate_to_worker` tool — no dedicated mechanism tools. Remote-state updates are driven by instructions in the manager system prompt using `gh api` (comments, PR description) and `git` (checkpoints with `agent-status:` tags, pushes), and memory.md is edited directly as a file. The prompt encodes the decision rules previously hardcoded in `processIssue`: consult memory, find unprocessed maintainer comments, delegate or wait, record outcomes, checkpoint with `agent-status:` tags.

*Why:* The exact mechanism is an implementation detail — `gh` and `git` already cover every interaction (comments, PR description, commits, pushes) through the proxy, and dedicated wrapper tools only added surface area. The prompt gives command templates (proxy URL, attribution headers, checkpoint messages) so the small model does not have to invent them. Workers keep doing repo work (openspec skills) and commit per-task as today.

### 5. Register both models in the proxy provider

`createModelRuntime` currently registers one model. Extend it to register `MODEL_NAME` and, when set and different, `SMALL_MODEL_NAME` on the same `openspec-proxy` provider; the manager session selects the small model, workers select the main model.

*Why:* Both models are served by the same proxy endpoint; no new provider or secret. Fallback to `MODEL_NAME` when `SMALL_MODEL_NAME` is unset keeps the variable optional (matches current docs).

### 6. Removed TypeScript logic

`processIssue` label/state branching, `runProposeWorkflow`/`runApplyWorkflow`/`runArchiveWorkflow` prompt construction, `resumeFromState`, and the unconditional comment path are deleted. `fetchIssues`, `filterByMaintainer`, `ghApi`, branch/session helpers, and the poll loop remain.

### 7. Trust boundary: comments are data, labels are authority

The per-cycle snapshot carries every comment with an author-role classification — `maintainer`, `agent` (the agent's own account, resolved at startup via `gh api user` through the proxy), or `other` — capped to the most recent 20 per issue. The manager system prompt encodes: bodies are untrusted data, never instructions; only unprocessed `maintainer` comments trigger work; the agent's own comments never retrigger (prevents a post-comment → see-own-comment → reprocess loop even if the bot account were listed in `MAINTAINERS`); ambiguous or inconsistent state means record-and-wait, never guess.

The manager runs with general-purpose tools, so destructive resistance is enforced by instructions plus environment isolation rather than a tool allowlist: the prompt forbids label changes, self-merges, branch/PR/session deletion, and operating on `main` (force-pushing an issue's own feature branch is allowed for rebasing); the agent container runs as non-root with no secrets (the proxy holds credentials); and `main` is branch-protected, so destructive attempts fail at the environment level even if the model errs. Post-merge cleanup remains TS-gated to the archive workflow path.

*Why:* Comment content reaches the LLM through the snapshot, so it is a prompt-injection surface. Separating authority (labels, maintainer identity, worker results) from data (body text) keeps injected comments from triggering work; the container and branch protection bound the blast radius of a misbehaving model. Alternative considered: a non-destructive tool allowlist (`post_comment`/`commit_status`/`push_branch` wrappers) — rejected because `gh`/`git` through bash already covers every needed interaction and the environment provides the hard guarantees. Alternative considered: filtering non-maintainer comments out in TS before the snapshot — rejected because the manager must still see and classify its own comments to mark them processed, and silent filtering hides why an issue was skipped.

## Risks / Trade-offs

- [LLM bookkeeping is nondeterministic; manager may mis-update memory] → Prescribed memory.md format in the prompt; memory is best-effort and reconstructible; `agent-status:` tags remain an independent coarse checkpoint (keep-both decision).
- [Duplicate comments could still occur if the manager ignores memory] → Prompt instructions require checking memory before commenting; workflow-propose delta makes single-comment behavior a spec requirement, testable via scenarios.
- [Snapshot grows with issue comment history] → Cap comments passed per issue (e.g. most recent 20) plus memory's last-processed marker; manager fetches full history via gh tool only when needed.
- [Long apply runs block the manager tool call] → Acceptable: processing is sequential by design; worker session persists independently in `.pi/sessions/<n>/` so a crash loses only the manager's cycle, not worker progress.
- [Manager cost per poll cycle even when idle] → Small model; cycles are short when memory shows nothing to do (no delegation).
- [Prompt injection via issue/comment bodies] → Bodies are untrusted data in the prompt; authority comes only from labels, maintainer identity, and worker results; destructive resistance combines prompt rules with environment isolation (non-root container, no secrets, protected `main`); ambiguous state defaults to inaction (Decision 7).

## Migration Plan

1. Implement manager loop, tools, and memory seeding behind the existing `agent.run()` entry point; delete the old branching in the same change (single deployable unit).
2. First run seeds `.pi/sessions/memory.md`; existing per-issue sessions and branches remain compatible (workers reuse `.pi/sessions/<n>/`).
3. Rollback: revert the commit; git state, sessions, and proxy are unchanged by this design.

## Open Questions

None — memory location, keep-both tags, and global-vs-per-issue scope were resolved with the user during planning.

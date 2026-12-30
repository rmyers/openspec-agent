# Design

## Context

See proposal.md — Why. Current state, from the code:

- `Agent.createWorkerSession` (src/agent.ts) builds `SessionManager.create(repoPath, sessionDir)`. In the pi SDK, `create` with no explicit session file always calls `newSession()` — it never resumes, so every delegation starts a blank worker even though `.pi/sessions/<issue>/` persists and stage-boundary compaction runs.
- `SessionManager.continueRecent(cwd, sessionDir)` is the SDK's documented "continue the most recent session in this directory, or create new if none" API.
- `buildSnapshot` (src/manager.ts) caps comments at `MAX_SNAPSHOT_COMMENTS` (20) and includes every body. Memory (src/memory.ts) is free-text markdown the manager maintains; fields are documented bullets under `## issue-<number>` headings, e.g. `last-processed-issue-comment: <id | timestamp | none>`.
- `createModelRuntime` registers every model with hardcoded `contextWindow: 128_000` and `maxTokens: 8_192`.

## Goals / Non-Goals

Goals:
- Workers continue the issue's persisted session; compaction output reaches the next stage.
- Snapshot bodies limited to unprocessed comments, computed mechanically.
- Model context window / max tokens overridable via environment.

Non-Goals: restricting manager/worker tool sets, proxy or GitHub-side push enforcement, per-model (main vs small) distinct geometry, on-demand comment fetching in place of snapshot bodies.

## Decisions

### D1: Resume via `SessionManager.continueRecent`
`createWorkerSession` switches from `SessionManager.create` to `SessionManager.continueRecent(repoPath, sessionDir)`. It selects the most recent session file in the issue's directory, so the next delegation continues the compacted session from the last stage; a first delegation for an issue starts a new session, as today.

Alternatives considered:
- Track the session file path ourselves in an issue state file — duplicates what `continueRecent`'s `findMostRecentSession` already does, and adds a file to keep in sync with cleanup.
- Pass the manager's summary forward in the task prompt only — keeps workers blank; the exact duplication this change removes.

The per-issue directory is dedicated to that issue (session isolation requirement) and is deleted by post-merge cleanup, so "most recent file in dir" is unambiguous. Existing session directories from before this change are resumed as-is — a pure improvement, no migration.

### D2: Delegation contract update is prompt text, not plumbing
`delegateParams.task`'s description and the manager playbook's context instructions are rewritten: the worker *may* carry compacted context from earlier stages of this issue; the task prompt SHALL state the new instruction and any unprocessed maintainer feedback verbatim, and include context only when it is not known to be carried (e.g. fresh issue, or memory notes say the session was lost). Verbatim feedback inclusion stays — it is the one piece of untrusted data whose fidelity matters and which the worker cannot safely self-fetch and select. No tool signature change: `issue_number`, `task`, `phase` stay.

Worker rules (src/worker.ts) are unchanged — they never claimed a blank start.

### D3: Snapshot body filtering parses memory's `last-processed-issue-comment`
A new pure function in src/manager.ts, e.g. `lastProcessedIssueCommentId(memory: string | null, issueNumber: number): number | null`, extracts the `## issue-<number>` section and reads the `last-processed-issue-comment:` bullet. `buildSnapshot` includes a comment body only when the comment id is greater than that id. Fail-open by construction:
- no memory / no section / value `none` / unparseable (e.g. a timestamp, which the format permits) → include bodies,
- this matches the spec scenario "Missing memory exposes bodies" and means a malformed memory file costs tokens, never withholds context the manager needs.

The comparison is id-only and content-blind, per the spec. The 20-comment cap and the `delegationGuardReason` truncation check operate on the capped id list exactly as today, so guard behavior is unchanged.

Alternatives considered: fetch comment bodies on demand via `gh api` when the manager needs them — larger change to manager prompt behavior and per-cycle API load, for the same token saving only in steady state. Rejected.

### D4: Model geometry via optional env vars
`AgentConfig` gains `modelContextWindow` and `modelMaxTokens` (numbers, defaults 128000 / 8192); the config loader reads `MODEL_CONTEXT_WINDOW` / `MODEL_MAX_TOKENS`, parses positive integers, and falls back to the default with a log line on a missing/non-numeric/non-positive value (spec: malformed falls back, startup never fails). `createModelRuntime` applies both values to every registered model (main and manager alike).

## Risks / Trade-offs

- [Worker context grows across stages and can drift into stale assumptions] → Stage compaction now actually runs ahead of the next stage (D1), and the contextWindow override (D4) keeps the SDK's own compaction honest for smaller models.
- [Resumed session from a very long history exceeds the real context window] → Same as above; operator sets `MODEL_CONTEXT_WINDOW` to the model's truth.
- [Manager starts assuming the worker knows context it doesn't (e.g. volume reset wiped the session dir)] → D2 keeps an explicit escape hatch in the tool description ("include context not known to be carried"); worker rules already force surfacing unknowns.
- [Memory parsing is brittle against free-text format drift] → Fail-open default (D3); a parse miss only restores today's behavior for that issue.
- [Resuming an archive-stage session after a long unmerged ready PR] → Acceptable: it carries the issue's history; archive sessions are simply not compacted, so the resume is a full-history resume bounded by the same context limits.

## Migration Plan

Deploy by running the new image; no state migration. Pre-existing per-issue session directories are resumed on the next delegation. Rollback: revert the change — delegations fall back to blank sessions and compaction becomes dead work again, which was the prior steady state; nothing persisted in the new shape that the old shape cannot ignore.

## Open Questions

None — per-model geometry distinction deferred to an operator decision, not a code question.

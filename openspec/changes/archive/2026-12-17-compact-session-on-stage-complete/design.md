# Design

## Context

The agent drives each issue through three label-driven stages — propose, apply, archive — and runs each stage as a Pi SDK prompt inside the issue's persistent session (`.pi/sessions/<issue-number>/`). The session survives across stages and restarts, so transcripts accumulate: the apply stage loads the whole propose conversation, review-loop reruns load the whole apply conversation, and context grows toward the model's window.

The Pi SDK exposes manual compaction through `AgentSession.compact(customInstructions?)`, the same path `/compact` uses: it summarizes messages before a cut point into a `CompactionEntry`, keeps recent messages verbatim, and rebuilds the context projection for subsequent requests. Automatic threshold compaction already exists as a safety net, but it only fires near the context limit and mid-run, where a stage boundary is a far better summarization point.

Constraints from the project:
- Resume-safe: state commits and pushes must not depend on compaction success.
- TypeScript strict mode; minimal dependencies (the SDK is already a dependency).
- Session state lives in `.pi/sessions/` and is never committed.

## Goals / Non-Goals

**Goals:**
- Compact the issue session when a stage that leaves the session alive for later stages completes (propose, apply).
- Give each compaction stage-specific instructions so the summary carries what the next stage needs.
- Keep workflow outcomes independent of compaction success.

**Non-Goals:**
- Threshold-conditional compaction or new compaction settings.
- Per-task compaction inside a single apply run.
- Changes to session storage, cleanup, or git-based state tracking.

## Decisions

### 1. Compact at stage completion, not per task

**Decision**: Call `session.compact()` once per workflow run, after `session.prompt()` completes and before `session.dispose()`.

**Rationale**:
- Stage boundaries are natural, predictable summarization points; the stage's work is finished and committed.
- The next stage (or a review-loop rerun) then starts from the summary plus recent messages instead of the full transcript.
- Per-task compaction would multiply LLM calls and could summarize mid-task state; automatic threshold compaction already handles overflow within a long run.

**Alternatives considered**:
- Rely only on automatic threshold compaction: rejected — it fires late, mid-run, and without stage-aware instructions.
- Start a fresh session per stage: rejected — it breaks the existing resume-safety design where session persistence lets the agent continue work across restarts, and it loses cross-stage context that summaries are meant to preserve cheaply.

### 2. Skip compaction for the archive stage

**Decision**: Do not compact after the archive workflow.

**Rationale**: `runArchiveWorkflow` is followed by `cleanupAfterMerge`, which deletes the session directory. A summary written to a session that is about to be deleted is wasted LLM work. The requirement is scoped to stages that leave the session alive for later stages.

### 3. Stage-specific compaction instructions

**Decision**: Add a pure helper `buildStageCompactionInstructions(stage: "propose" | "apply"): string` and pass its result to `session.compact()`.

**Rationale**:
- `compact()` accepts optional instructions that focus the generated summary; stage-aware instructions make the summary useful to the next stage (propose → change created, decisions, task outline; apply → tasks done, files changed, branch/PR state, remaining work).
- A pure function follows the existing `buildIssueAttributionHeaders` pattern and is unit-testable without the SDK.

### 4. Failure-tolerant compaction

**Decision**: Wrap each `session.compact()` call in try/catch; on failure, log the error and continue to dispose.

**Rationale**:
- Compaction is an LLM call through the proxy and can fail (network, provider errors, cancellation).
- The workflow's contract — comment on the issue, commit `agent-status:`, push the branch — must not regress because summarization failed. The session remains persisted, and automatic compaction still protects later prompts.
- Ordering detail: in `runProposeWorkflow` the assistant response is read via `session.getLastAssistantText()` **before** compacting, so compaction can never affect the returned response.

### 5. No new configuration

**Decision**: Compaction at stage completion is unconditional; no environment variables or settings are added.

**Rationale**: The cost is one summary LLM call per stage, which is small relative to the stage's own work, and the benefit (bounded, relevant context for every subsequent stage) applies to every issue. Existing `compaction` settings in `.pi/settings.json` continue to govern automatic compaction independently.

**Attribution note**: Compaction requests go through the same registered provider and the issue-attribution extension already attached to every session, so they are logged by the proxy with the issue number — no extra wiring.

## Risks / Trade-offs

**Risk**: Summaries lose detail needed by a later stage.
→ **Mitigation**: Stage-specific instructions target what the next stage needs; recent messages (default ~20k tokens) are kept verbatim; maintainers can still read the full session file in `.pi/sessions/` for debugging.

**Risk**: Extra LLM call per stage adds cost/latency.
→ **Mitigation**: One call per stage boundary, far cheaper than carrying full transcripts through every subsequent request; failures are non-blocking.

**Risk**: Compaction races with an active run.
→ **Mitigation**: `compact()` is only called after `session.prompt()` has completed and before dispose; the SDK aborts any in-flight operation as part of manual compaction, but our call sites never have one.

**Trade-off**: Unconditional compaction (vs. threshold-gated) may summarize very small sessions where the benefit is marginal.
→ **Accepted**: Simplicity and uniform behavior outweigh saving one small summary call; a threshold gate can be added later if cost data warrants it.

## Migration Plan

No migration needed. Existing sessions pick up the behavior on their next stage completion; no session files or state tags change format. Rollback is a revert of the `src/agent.ts` change — persisted sessions remain valid either way.

## Open Questions

None.

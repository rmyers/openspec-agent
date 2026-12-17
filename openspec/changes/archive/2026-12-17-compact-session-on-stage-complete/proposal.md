# Proposal

## Why

Each issue gets one Pi SDK session that persists across workflow stages (propose → apply → archive) and across agent restarts. Today nothing trims that session between stages, so every later stage inherits the full transcript of all earlier work: context grows toward the model's window, requests get slower and more expensive, and Pi's automatic threshold compaction can fire mid-task at an unpredictable point. Compacting the session at stage boundaries replaces the completed stage's transcript with a focused summary, so the next stage starts with clean, relevant context.

Issue: #2 — "Change the agent to compact the session when completing a stage". Implementation branch: `issue-2`.

## What Changes

- After the **propose** workflow prompt completes, the agent calls the SDK's manual compaction entry point `session.compact(instructions)` with propose-stage instructions (change created, key decisions, task outline) before disposing the session.
- After the **apply** workflow prompt completes, the agent calls `session.compact(instructions)` with apply-stage instructions (tasks completed, files changed, branch/PR state, remaining work) before disposing the session.
- A new pure helper `buildStageCompactionInstructions(stage)` returns the per-stage instruction text, unit-testable without the SDK (same pattern as `buildIssueAttributionHeaders`).
- Compaction failures are logged and never block the workflow: state commits and branch pushes proceed regardless, and Pi's automatic compaction remains the safety net for later prompts.
- The **archive** stage does not compact: its session is deleted immediately afterward by cleanup, so a summary would be wasted work.

## Capabilities

### New Capabilities

(none)

### Modified Capabilities

- `pi-session-management`: new requirement — the agent SHALL compact an issue's Pi session when a workflow stage that leaves the session alive for later stages completes, with stage-specific summary instructions and failure-tolerant behavior.

## Impact

- `src/agent.ts`: compaction calls in `runProposeWorkflow` and `runApplyWorkflow`; new pure helper for stage instructions.
- `src/test/agent.test.ts`: unit tests for the instruction helper.
- `docs/architecture.md`: Session Management section documents stage-boundary compaction.
- No new dependencies, no configuration changes; compaction requests reuse the existing proxy-backed provider and issue attribution, so they appear in proxy logs with the issue number.

**Out of scope:** threshold-conditional compaction (compact only above a token count); user-facing compaction settings; per-task compaction inside the apply run (automatic threshold compaction already covers mid-run overflow); changes to session storage, cleanup, or state tracking.

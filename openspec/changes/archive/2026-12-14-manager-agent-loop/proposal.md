# Proposal

Branch: `manager-agent-loop` (no upstream issue number; internal architecture change)

## Why

The TypeScript loop hard-codes workflow decisions and tracks state as a single `agent-status:` scalar parsed from the last commit message. This is brittle: an issue labeled `agent:propose` re-runs the proposal LLM call and re-posts the same issue comment on every poll cycle, even when the proposal already exists and no new feedback has arrived. Rich state (which tasks are done, which comments were processed, which runs errored) has nowhere to live.

## What Changes

- Add a **manager agent** running on `SMALL_MODEL_NAME` that owns the business logic: each poll cycle it reads a global memory file plus fresh issue/label/comment data, decides the best action per issue (delegate work, wait, or none), and records outcomes.
- Add a global **memory file** (`.pi/sessions/memory.md`, never committed) tracking every open issue: phase, last processed comment, pending work, errors, and results reported by workers. It is the shared state that makes actions idempotent — e.g. "proposal posted, awaiting feedback, no new comments → do nothing".
- The manager delegates actual work to **worker sessions** (per-issue Pi SDK sessions on `MODEL_NAME`) through a delegation tool; workers report results back and the manager updates memory.
- **BREAKING** (internal): the TypeScript loop shrinks to polling, fetching, and session lifecycle. The label/state branching in `processIssue`, the duplicate-prone commenting path, and the `resumeFromState` stub are removed.
- Keep `agent-status:` commit tags as coarse resume checkpoints; memory.md becomes the fine-grained source of truth for decisions.
- Add trust and safety rules: issue/comment bodies are untrusted data, never instructions; comments from non-maintainers and the agent's own account never trigger work; ambiguous state defaults to inaction; the manager stays inside the workflow (no label changes, self-merges, or deletions; `main` untouched), with destructive resistance backed by the non-root container and branch protection.
- `SMALL_MODEL_NAME` becomes operational (manager model), falling back to `MODEL_NAME` when unset.

## Capabilities

### New Capabilities

- `agent-memory`: the global memory file — structure, per-issue entries, persistence, and reconstruction after loss.
- `manager-loop`: the manager agent decision loop — reads memory plus GitHub state, chooses an action or none, delegates to workers, records results via `gh`/`git`/file edits per instructions, and enforces trust boundaries (untrusted content, comment authorship, default to inaction, workflow scope).

### Modified Capabilities

- `workflow-propose`: proposal comments and reruns become idempotent, gated by memory (rerun only on unprocessed maintainer feedback; never duplicate comments).
- `workflow-apply`: reruns on review feedback are gated by memory (only unprocessed feedback triggers work).
- `pi-session-management`: adds the manager session (small model, delegation tool) alongside per-issue worker sessions.

## Impact

- Code: `src/agent.ts` (loop shrinks), new manager/delegation modules, `src/config-loader.ts` (smallModelName becomes operational).
- Ops: `.pi/sessions/memory.md` lives on the pi-sessions volume; no new secrets; proxy unchanged.
- Docs: `docs/architecture.md`, `docs/usage.md`.

Out of scope: proxy service changes, CI archive checks, automatic label transitions, parallel processing of multiple issues, committing memory.md to the repo.

# Proposal

## Why

The label-driven phase machine (`agent:propose` → `agent:apply` → `agent:archive`) is too restrictive: every transition requires a maintainer to change labels, and the manager runs on every poll regardless of whether anything changed. Maintainers naturally express intent through comments ("apply this change") and pull request reviews (approve / request changes). The workflow should follow those signals: one opt-in label, intent-driven phases, PR-review-driven archive — with a deterministic evidence gate deciding when the manager runs at all.

Branch: `evidence-gated-polling`, off `main`. No GitHub issue number: this is user-driven design work.

## What Changes

- **Single `agent` label** opts an issue into the workflow; phase derives from memory and GitHub state, never from labels. Legacy `agent:*` labels stay in scope for compatibility; phase labels are ignored.
- **Intent-driven transitions**: maintainer issue comments drive the propose phase — revision feedback revises the proposal, apply/approve intent ("apply this change") starts the apply stage, ambiguous intent records and waits.
- **PR-driven review loop**: maintainer PR comments or `CHANGES_REQUESTED` reviews revise the implementation; an `APPROVED` review by a maintainer triggers archive (merge PR + archive spec via the existing workflow). The `agent:archive` label is retired.
- **Evidence gate** (new `src/evidence.ts`): one GraphQL query per poll selecting only ids, authors, timestamps, labels, states, `reviewDecision`, and shas — issue comments, PR comments, PR state/review state, branch refs — persisted to a TS-owned `evidence.json` (never committed, separate from manager memory.md).
- **Gate**: the manager cycle runs only when the evidence diff shows new input (new maintainer issue or PR comment, reviewDecision change, PR state/merged change, issue opt-in/opt-out, manager signals) or the evidence file is missing/corrupt; otherwise one log line and zero LLM calls. Agent-produced changes never fire the gate.
- **Manager wake-up signals**: manager-written failures or pending work in evidence.json fire exactly one follow-up cycle.
- Manager prompt, memory template, and delegation guard reworked for the single-label, intent-driven model.

## Out of scope

- No changes to worker mechanics (propose/apply/archive commands, per-task commits, post-merge cleanup).
- No auto-merge outside the archive workflow; trust rules unchanged (maintainer-only triggers, bodies are data).
- No heartbeat or fallback manager invocation; no proxy changes.
- PR comment intent beyond change requests and approval is recorded, not acted on.

## Capabilities

### New Capabilities
- `evidence-gating`: evidence collection, the evidence file format, the diff gate that decides whether a manager cycle runs, and manager wake-up signals.

### Modified Capabilities
- `issue-polling`: single-label scope; evidence-first polling instead of full-detail fetches every poll.
- `manager-loop`: gate-fired cycles; intent interpretation; PR comments join classification and trust rules.
- `workflow-propose`: single-label trigger; apply-intent handoff to the apply stage.
- `workflow-apply`: apply triggered by a maintainer intent comment; review loop via PR comments and reviews.
- `workflow-archive`: archive triggered by a maintainer PR approval; label references removed.

## Impact

- Code: new `src/evidence.ts`; `src/agent.ts` (label check, pollOnce gating, snapshot PR fields); `src/manager.ts` (prompt playbook, delegation guard, snapshot); `src/memory.ts` (template fields).
- Tests: unit tests for query building, parsing, projection, gate matrix, guard, and prompt; harness fake GitHub gains a `/graphql` endpoint; integration tests for idle-skip, comment-fires, approval-fires, and the signal loop.
- Docs: `docs/architecture.md` state machine and polling sections.
- Runtime: one GraphQL call per poll (point-based rate limit, negligible at 60s intervals); `evidence.json` lives on the existing `pi-sessions` volume.

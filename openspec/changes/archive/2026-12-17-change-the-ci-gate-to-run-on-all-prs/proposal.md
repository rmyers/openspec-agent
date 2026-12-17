# Proposal

## Why

The CI archive gate (`.github/workflows/ci.yml`, job `check-archived`) only runs its check when a PR carries the `agent:archive` label; otherwise it prints "No agent:archive label, skipping archive check" and passes. A PR can therefore be merged with an active, unarchived OpenSpec change simply because nobody applied the label — the gate silently skips. The gate should run on ALL pull requests and fail while any change is still active, making archiving a required pre-merge step instead of an opt-in check.

Issue: #6 — "change the ci gate to run on all PR's". Implementation branch: `issue-6`.

## What Changes

- The `check-archived` CI job runs on every pull request targeting `main`, regardless of PR labels.
- The job fails whenever active (not-yet-archived) changes exist in `openspec/changes/` (excluding `archive/` and `.gitkeep`).
- The job's name and failure output carry a note that this test will fail until the PR is approved and the change is archived.
- The `agent:archive` label condition is removed from the gate logic. The label still drives the agent's archive workflow; it no longer gates the CI check.
- The job is scoped to `pull_request` events so pushes to `main` (which happen after archive merges) are not blocked.

## Capabilities

### New Capabilities

(none)

### Modified Capabilities

- `workflow-archive`: the requirement "CI check verifies spec archived before merge" changes from a label-conditional check to a gate that runs on all PRs and fails while any change is active, with an explicit note that the test fails until the PR is approved and the change is archived.

## Impact

- `.github/workflows/ci.yml`: `check-archived` job — drop the label condition, always run the archive check on PRs, add the expected-failure note to the job name and failure message.
- `docs/architecture.md`: update the "CI Integration" section to describe the always-on gate.
- No changes to `src/` agent code and no new dependencies; the `agent:archive` label still triggers the agent's archive workflow as before.

**Out of scope:** changes to the agent's label-driven archive workflow (`src/agent.ts`); branch-protection or required-check settings (repo configuration, handled out of band); gating `push` events to `main`; changes to the archive process itself.

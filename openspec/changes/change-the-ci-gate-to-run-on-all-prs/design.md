# Design

## Context

The `check-archived` job in `.github/workflows/ci.yml` is triggered for all pull requests and pushes to `main`, but it only performs the archive check when the PR carries the `agent:archive` label; otherwise it logs "No agent:archive label, skipping archive check" and passes. The `agent:archive` label is applied by the agent's archive workflow, so a PR that reaches review without the label bypasses the gate entirely. The `workflow-archive` spec currently describes the check as label-conditional ("GIVEN a PR has label `agent:archive` ..."). Issue #6 asks for the check to run on all PRs and fail while a change is unarchived, with a note that the failure is expected until the PR is approved and the change is archived.

## Goals / Non-Goals

**Goals:**
- Run the archive check on every pull request targeting `main`, independent of labels.
- Fail the check while any active change exists in `openspec/changes/` (excluding `archive/` and `.gitkeep`).
- Make the expected-failure note visible to contributors in the check's name and output.

**Non-Goals:**
- Changing the agent's label-driven archive workflow or merge behavior in `src/agent.ts`.
- Branch-protection or required-check settings (repository configuration, out of band).
- Gating `push` events to `main`.

## Decisions

1. **Remove the label condition, keep the active-changes probe.** The check fails if `openspec/changes/` contains anything besides `archive/` and `.gitkeep`. This reuses the existing detection logic and simply makes it unconditional. Alternative considered: resolve the PR's linked issue/branch to find its specific change — rejected as more complex and unnecessary; any active change blocks merge.
2. **Scope the job to `pull_request` events.** Add `if: github.event_name == 'pull_request'` to the job so pushes to `main` are not blocked. Archiving happens after the PR merges, so a push-time failure would be a false alarm on an already-merged change. Alternative: keep the check on push events too — rejected for that reason.
3. **Put the note in the job name and failure message.** The job is named "Check if spec is archived (fails until PR approved and change archived)" and the failure output repeats the note. Alternative: a YAML comment only — rejected because contributors see check output, not workflow source.

## Risks / Trade-offs

- PRs unrelated to OpenSpec work (e.g., docs-only) also fail while any change is active. This is intentional per issue #6: the gate is a blanket "no unarchived changes" rule. The note explains the expected failure, and the check passes once the change is archived.
- The gate relies on the `openspec/changes/` directory listing; changes that exist only on other branches are not detected — same as current behavior.

## Review follow-up (issue #6, PR #7)

Per maintainer review feedback, the gate now only runs on pull requests marked "ready for review" (non-draft): both `check-archived` and `test` are guarded with `if: ${{ !github.event.pull_request.draft }}`, and the `pull_request` trigger explicitly lists `types: [opened, synchronize, reopened, ready_for_review]` so checks re-run when a draft PR is marked ready for review. "All pull requests" therefore means all non-draft PRs, regardless of the `agent:archive` label. Pushes to `main` still always run (the draft guard is true when no pull_request event context exists).

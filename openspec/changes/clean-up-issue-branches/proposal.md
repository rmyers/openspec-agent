# Proposal

Issue: #12. Branch: `issue-12`.

## Why

Post-merge cleanup is broken and in the wrong layer. When a poll detects a merged PR, `cleanupAfterMerge` in `src/agent.ts` runs `git branch -D issue-<n>` — but the repository clone is always left checked out on that issue branch (worker sessions operate there), so git refuses:

```
error: cannot delete branch 'issue-6' used by worktree at '/app/repo'
```

The failure is swallowed into a misleading "Branch issue-6 may not exist locally" log while the session directory is still deleted, leaving an inconsistent state: session gone, branch alive. The cleanup is also a raw TS action, so no LLM can assess the failure or retry correctly. Per the issue, the TS side should be minimal — setup and calling the manager when there is work — with cleanup handled by the manager LLM.

## What Changes

- **Fix the branch-cleanup flow**: before deleting an issue branch, the worktree SHALL check out `main` (git refuses to delete a branch checked out by a worktree). A branch that does not exist locally is treated as already-clean — success, not an error. Cleanup is idempotent and silent when nothing remains.
- **Move cleanup to the manager LLM**: `src/agent.ts` keeps only detection (merged/closed PR evidence) and invokes the manager cycle with the cleanup targets in its snapshot; the raw `git branch -D` / `rm -rf` actions are removed from TS. The manager performs the cleanup (check out `main`, delete the local branch, delete the session directory), assesses failures, and retries in later cycles.
- **Manager prompt update**: the "never delete branches or sessions" rule is narrowed — the manager MAY delete the local issue branch and session directory of a merged or closed issue as post-merge cleanup, with the check out `main` first step; all other destructive actions remain forbidden.
- **Snapshot plumbing**: `ManagerSnapshot` carries merged/closed issue cleanup targets so a cleanup cycle runs even when the evidence gate would not otherwise fire.

## Out of scope

- No changes to remote branch deletion, PR merging, labels, or the evidence gate itself.
- No changes to worker sessions, delegation guards, or the archive workflow's sync behavior.
- No new credentials or services; cleanup uses the existing repo clone.

## Capabilities

### Modified
- `manager-loop`: post-merge cleanup is a manager responsibility with an explicit playbook; the destructive-action prohibition is scoped accordingly.
- `pi-session-management`: session cleanup after completion is performed by the manager, checks out `main` before deleting the branch, and tolerates a missing local branch.
- `workflow-archive`: cleanup after PR merge follows the same manager-owned, worktree-safe flow.

## Impact

- Code: `src/agent.ts` (remove raw cleanup, invoke manager with cleanup targets), `src/manager.ts` (prompt + snapshot).
- Tests: agent unit tests for cleanup-trigger behavior; manager prompt tests for the cleanup playbook.
- Docs: `docs/architecture.md` post-merge cleanup section; `CHANGELOG.md` updated.

## Approval

- status: accepted
- accepted-by: rmyers
- date: 2026-12-18

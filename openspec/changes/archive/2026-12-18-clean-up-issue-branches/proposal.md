# Proposal

Issue: #12. Branch: `issue-12`.

## Why

Post-merge cleanup is broken and in the wrong layer. When a poll detects a merged PR, `cleanupAfterMerge` in `src/agent.ts` runs `git branch -D issue-<n>` — but the repository clone is always left checked out on that issue branch (worker sessions operate there), so git refuses:

```
error: cannot delete branch 'issue-6' used by worktree at '/app/repo'
```

The failure is swallowed into a misleading "Branch issue-6 may not exist locally" log while the session directory is still deleted, leaving an inconsistent state: session gone, branch alive. The cleanup is also a raw TS action, so no LLM can assess the failure or retry correctly. Per the issue, the TS side should be minimal — setup and calling the manager when there is work — with cleanup handled by the manager LLM.

## What Changes

- **Fix the branch-cleanup flow**: cleanup becomes a manager decision — after an issue's PR is merged or closed without merging, the manager deletes the issue's leftover local branch and session directory itself, deciding the mechanics on its own, so out-of-date storage does not fill the disk.
- **Move cleanup to the manager LLM**: `src/agent.ts` gathers deterministic evidence only — no checks, detection, or transition logic — and the raw `git branch -D` / `rm -rf` actions are removed from TS. The manager snapshot carries `lastEvidence` (the previous poll's report) and `currentEvidence` (this poll's report); the manager compares them to decide every action, including which issues' workflows have ended (PR merged or closed without merging) and therefore need post-merge cleanup. The manager performs the cleanup itself — deciding what to clean up and how — and retries in later cycles if a cleanup fails.
- **Manager prompt update**: the "never delete branches or sessions" rule is narrowed — the manager MAY delete the local issue branch and session directory of a merged or closed issue as post-merge cleanup; all other destructive actions remain forbidden.
- **Snapshot plumbing**: `ManagerSnapshot` carries `lastEvidence` and `currentEvidence` so the manager compares the two reports itself. Incomplete cleanups resume via the manager's wake-up signals (the gate fires on signals), so no cleanup target is ever computed or tracked in TypeScript.

## Out of scope

- No changes to remote branch deletion, PR merging, labels, or the evidence gate itself.
- No changes to worker sessions, delegation guards, or the archive workflow's sync behavior.
- No new credentials or services; cleanup uses the existing repo clone.

## Capabilities

### Modified
- `manager-loop`: post-merge cleanup is a manager responsibility with brief disk-hygiene guidance — the manager decides what to clean up and how; the destructive-action prohibition is scoped accordingly.
- `pi-session-management`: session cleanup after completion is performed by the manager, which decides the mechanics itself.
- `workflow-archive`: cleanup after PR merge follows the same manager-owned flow.

## Impact

- Code: `src/agent.ts` (remove raw cleanup and detection logic, pass the evidence pair to the manager), `src/manager.ts` (prompt + snapshot), `src/memory.ts` (remove the TS-side cleanup-state helper).
- Tests: agent unit tests for the evidence-only boundary; manager prompt tests for the evidence comparison and cleanup playbook.
- Docs: `docs/architecture.md` post-merge cleanup section; `CHANGELOG.md` updated.

## Approval

- status: accepted
- accepted-by: rmyers
- date: 2026-12-18

## Review revision (PR #14)

Maintainer review (rmyers, inline comment on `src/agent.ts`): agent.ts should
only gather deterministic evidence — no checks, detection, or transition logic
— and the manager LLM should compare `last_evidence` against
`current_evidence` and decide all actions, including cleanup targets. This
revision removes `detectCleanupTargets` and the cleanup-target plumbing, passes
the evidence pair in the manager snapshot, and moves cleanup-target
determination into the manager prompt. Tracked as tasks 5.1–5.2.

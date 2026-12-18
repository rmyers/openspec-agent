# Tasks

## 1. Fix the branch-cleanup flow (worktree-safe deletion)

- [x] 1.1 Rework the post-merge cleanup so the repository worktree is never asked to delete the branch it has checked out: check out `main` in `config.repoPath` before deleting `issue-<n>`, and treat "branch may not exist locally" as success (idempotent, silent on repeat cycles); verify with unit tests covering the merged-branch case, the missing-local-branch case, and the branch-checked-out-in-worktree case

## 2. Move cleanup to the manager LLM (minimal TS)

- [x] 2.1 Reduce `src/agent.ts` to detection and invocation: keep merged/closed-PR detection in `pollOnce`, pass cleanup targets into the manager snapshot, and run a manager cycle for them even when the evidence gate does not fire; remove the raw `git branch -D` and `rm -rf` actions from TS; verify with agent unit tests that cleanup triggers a manager cycle and that TS performs no branch or session deletion itself
- [x] 2.2 Extend the manager system prompt in `src/manager.ts` with the cleanup playbook: for each merged or closed issue, check out `main`, delete the local branch `issue-<n>` (a missing local branch is success), delete the session directory, record completion in memory, and retry on failure in a later cycle; narrow the "never delete branches or sessions" rule so post-merge cleanup of merged/closed issues is the one permitted destructive action; verify with prompt unit tests
- [x] 2.3 Ensure cleanup state is resume-safe: memory records which issues are cleaned up so repeated polls neither re-run nor error, and a partially completed cleanup (branch deleted, session not, or vice versa) completes on the next cycle; verify with unit tests

## 3. Documentation

- [x] 3.1 Update `docs/architecture.md` to describe manager-owned post-merge cleanup (worktree-safe deletion, retry semantics) and update `CHANGELOG.md`

## 4. Verification

- [x] 4.1 Run `npm run lint && npm run typecheck && npm test` and `openspec validate clean-up-issue-branches --strict`; verify all pass

## 5. Review revision — evidence-only agent (PR #14 maintainer review)

- [x] 5.1 Strip the remaining detection logic from `src/agent.ts` per the maintainer's inline review: remove `detectCleanupTargets` and the cleanup-target plumbing so agent.ts only gathers deterministic evidence; carry `lastEvidence` and `currentEvidence` in the manager snapshot and let the manager prompt compare them and decide every action, including cleanup targets; remove the now-unused `cleanupRecordedComplete` TS helper; update the agent, manager, memory, and manager-loop unit tests
- [ ] 5.2 Keep the artifacts consistent with the revision: update the delta specs, `docs/architecture.md`, and `CHANGELOG.md`; run `npm run lint && npm run typecheck && npm test` and `openspec validate --all --strict` and verify all pass

## Workflow follow-up

- Archive the change after the project's review requirements are satisfied.
- Verify the archived result.

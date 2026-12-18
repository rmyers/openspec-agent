# Tasks

## 1. Fix the branch-cleanup flow (worktree-safe deletion)

- [x] 1.1 Rework the post-merge cleanup so the repository worktree is never asked to delete the branch it has checked out: check out `main` in `config.repoPath` before deleting `issue-<n>`, and treat "branch may not exist locally" as success (idempotent, silent on repeat cycles); verify with unit tests covering the merged-branch case, the missing-local-branch case, and the branch-checked-out-in-worktree case

## 2. Move cleanup to the manager LLM (minimal TS)

- [ ] 2.1 Reduce `src/agent.ts` to detection and invocation: keep merged/closed-PR detection in `pollOnce`, pass cleanup targets into the manager snapshot, and run a manager cycle for them even when the evidence gate does not fire; remove the raw `git branch -D` and `rm -rf` actions from TS; verify with agent unit tests that cleanup triggers a manager cycle and that TS performs no branch or session deletion itself
- [ ] 2.2 Extend the manager system prompt in `src/manager.ts` with the cleanup playbook: for each merged or closed issue, check out `main`, delete the local branch `issue-<n>` (a missing local branch is success), delete the session directory, record completion in memory, and retry on failure in a later cycle; narrow the "never delete branches or sessions" rule so post-merge cleanup of merged/closed issues is the one permitted destructive action; verify with prompt unit tests
- [ ] 2.3 Ensure cleanup state is resume-safe: memory records which issues are cleaned up so repeated polls neither re-run nor error, and a partially completed cleanup (branch deleted, session not, or vice versa) completes on the next cycle; verify with unit tests

## 3. Documentation

- [ ] 3.1 Update `docs/architecture.md` to describe manager-owned post-merge cleanup (worktree-safe deletion, retry semantics) and update `CHANGELOG.md`

## 4. Verification

- [ ] 4.1 Run `npm run lint && npm run typecheck && npm test` and `openspec validate clean-up-issue-branches --strict`; verify all pass

## Workflow follow-up

- Archive the change after the project's review requirements are satisfied.
- Verify the archived result.

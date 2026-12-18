# Spec Delta

## MODIFIED Requirements

### Requirement: Cleanup after PR merge
The manager SHALL delete the local branch and session directory when the PR is merged, checking out `main` in the repository worktree before deleting the branch so the worktree never blocks its own deletion. Cleanup SHALL be idempotent: a missing local branch is success, and repeated polls neither error nor re-log.

#### Scenario: Local cleanup after merge
- **WHEN** the PR for issue #42 is merged
- **THEN** the manager checks out `main`, deletes local branch `issue-42`, and deletes session directory `.pi/sessions/42/`

#### Scenario: Remote branch already deleted
- **GIVEN** GitHub has deleted the remote branch after merge
- **WHEN** the agent polls and detects the remote branch is gone
- **THEN** the manager cleans up the local branch and session

#### Scenario: Branch checked out in the worktree
- **GIVEN** the repository clone is on branch `issue-42` when the merge is detected
- **WHEN** cleanup runs
- **THEN** `main` is checked out before the branch deletion and no "used by worktree" error occurs

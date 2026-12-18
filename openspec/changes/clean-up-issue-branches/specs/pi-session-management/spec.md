# Spec Delta

## MODIFIED Requirements

### Requirement: Session cleanup after completion
The manager SHALL delete the session directory and the local issue branch when an issue's PR is merged or closed without merging. Before deleting the branch, the manager SHALL check out `main` in the repository worktree so the branch is not the one checked out by the worktree. A local branch that does not exist SHALL be treated as already deleted — success, not an error. Cleanup SHALL be idempotent and SHALL NOT error on repeated cycles.

#### Scenario: PR merged triggers cleanup
- **WHEN** the PR for issue #42 is merged
- **THEN** the manager checks out `main`, deletes local branch `issue-42`, and deletes `.pi/sessions/42/`

#### Scenario: PR closed without merge
- **WHEN** the PR for issue #42 is closed without merging
- **THEN** the manager checks out `main`, deletes local branch `issue-42`, and deletes `.pi/sessions/42/`

#### Scenario: Branch checked out by the worktree
- **GIVEN** the repository clone has branch `issue-42` checked out
- **WHEN** cleanup runs for issue #42
- **THEN** `main` is checked out first and the branch deletion succeeds without a "used by worktree" error

#### Scenario: Branch missing locally
- **GIVEN** local branch `issue-42` does not exist
- **WHEN** cleanup runs for issue #42
- **THEN** the missing branch is not reported as an error and the session directory is still deleted

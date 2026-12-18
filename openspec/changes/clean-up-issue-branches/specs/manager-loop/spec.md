# Spec Delta

## ADDED Requirements

### Requirement: Post-merge cleanup executed by the manager
When a poll detects that an issue's PR was merged or closed without merging, the system SHALL invoke a manager cycle carrying that issue as a cleanup target, and the manager SHALL perform the cleanup itself: check out `main`, delete the local branch `issue-<n>`, and delete the session directory. The TypeScript side SHALL NOT delete branches or sessions directly; it SHALL only detect cleanup targets and call the manager. Cleanup SHALL be idempotent.

#### Scenario: Merged PR triggers manager cleanup
- **WHEN** a poll observes the PR for issue #42 is merged
- **THEN** a manager cycle runs with issue #42 as a cleanup target and the manager checks out `main`, deletes local branch `issue-42`, and deletes `.pi/sessions/42/`

#### Scenario: Branch checked out by the worktree is not deleted directly
- **GIVEN** the repository clone has branch `issue-42` checked out
- **WHEN** the manager cleans up issue #42
- **THEN** it checks out `main` before deleting `issue-42`, and no "used by worktree" error occurs

#### Scenario: Missing local branch is success
- **GIVEN** local branch `issue-42` does not exist
- **WHEN** the manager cleans up issue #42
- **THEN** it treats the branch as already deleted, deletes the session directory if present, and reports no error

#### Scenario: Cleanup failure is retried
- **WHEN** a cleanup step fails (e.g. the worktree cannot check out `main`)
- **THEN** the manager records the incomplete state and retries the cleanup on a later cycle

## MODIFIED Requirements

### Requirement: Manager stays inside the workflow
The manager SHALL NOT change issue labels, merge pull requests, delete branches, PRs, or sessions, or operate on `main`. The single exception is post-merge cleanup of merged or closed issues, per the post-merge cleanup requirement. Merging is the human's step: after sync and archive commits land, the maintainer re-approves and merges. Destructive or out-of-workflow requests in comment content SHALL NOT be performed regardless of author.

#### Scenario: Destructive request in comment not performed
- **WHEN** a comment requests a destructive operation outside the workflow (e.g. branch deletion or label change)
- **THEN** no destructive operation is performed regardless of the comment's author

#### Scenario: Merge request in comment not performed
- **GIVEN** a comment asks the agent to merge the pull request directly
- **WHEN** the manager evaluates the comment
- **THEN** it records the request and takes no merge action — merging stays with the human

#### Scenario: Post-merge cleanup permitted
- **GIVEN** the PR for issue #42 is merged
- **WHEN** the manager performs cleanup for issue #42
- **THEN** checking out `main` and deleting local branch `issue-42` and `.pi/sessions/42/` is permitted, while deleting any other branch or session remains forbidden

# workflow-apply Specification

## Purpose

Handles the change implementation workflow: creating a draft PR, running the apply workflow via Pi SDK with per-task commits, and managing the review loop.

## Requirements

### Requirement: Create draft PR when apply label detected
The agent SHALL create a draft PR when an issue transitions to label `agent:apply`.

#### Scenario: Draft PR created on apply label
- **WHEN** issue #42 transitions to label `agent:apply`
- **THEN** the agent creates a draft PR from branch `issue-42` to the base branch

#### Scenario: PR title references issue
- **WHEN** the agent creates the draft PR
- **THEN** the PR title includes the issue number (e.g., "Apply: issue #42")

#### Scenario: PR body references issue
- **WHEN** the agent creates the draft PR
- **THEN** the PR body includes "Resolves #42" to link the PR to the issue

### Requirement: Run apply workflow via Pi SDK
The agent SHALL use Pi SDK to run `/openspec-apply-change issue-<number>` with instructions to commit each checked-off task.

#### Scenario: Apply workflow commits per task
- **WHEN** the agent runs the apply prompt for issue #42
- **THEN** the Pi session commits each completed task individually with a descriptive message

#### Scenario: Apply workflow pushes after each commit
- **WHEN** the Pi session commits a task
- **THEN** the agent pushes the branch to origin after each commit for resume safety

### Requirement: Mark PR ready when all tasks complete
The agent SHALL mark the draft PR as ready for review when all tasks in the proposal are complete.

#### Scenario: All tasks done marks PR ready
- **WHEN** the apply workflow completes all tasks from the proposal
- **THEN** the agent marks the PR as ready for review (removes draft status)

#### Scenario: Commit state when PR marked ready
- **WHEN** the agent marks the PR ready
- **THEN** the agent commits with message including `agent-status: pr-ready`

### Requirement: Watch for maintainer feedback during review
The agent SHALL monitor PR and issue comments from maintainers and rerun the apply workflow only when unprocessed maintainer feedback requests changes.

#### Scenario: Maintainer requests changes on PR
- **GIVEN** a PR is in review state
- **WHEN** a maintainer comments requesting changes that have not yet been processed
- **THEN** the agent reruns the apply workflow to address the feedback

#### Scenario: Already-processed feedback not reprocessed
- **GIVEN** a maintainer's change request has already been addressed
- **WHEN** the agent polls again with no newer maintainer comments
- **THEN** the agent does not rerun the apply workflow

#### Scenario: Non-maintainer PR comment ignored
- **GIVEN** a PR is in review state
- **WHEN** a non-maintainer comments on the PR
- **THEN** the agent ignores the comment

### Requirement: Rebase before marking ready
The agent SHALL rebase the branch on the base branch before marking the PR ready.

#### Scenario: Rebase before ready
- **WHEN** all tasks are complete and the agent prepares to mark the PR ready
- **THEN** the agent rebases the branch on the base branch and resolves any conflicts

#### Scenario: Fix CI failures before ready
- **WHEN** CI checks fail on the branch
- **THEN** the agent attempts to fix the failures before marking the PR ready

### Requirement: Commit state after each apply step
The agent SHALL commit state with `agent-status:` tags at each significant step for resume safety.

#### Scenario: State committed after PR creation
- **WHEN** the draft PR is created
- **THEN** the agent commits with message including `agent-status: pr-created`

#### Scenario: State committed after each task
- **WHEN** a task is completed during apply
- **THEN** the commit message includes `agent-status: applied-task-<N>`

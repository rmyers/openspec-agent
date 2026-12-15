# workflow-apply Specification

## Purpose

Handles the change implementation workflow: creating a draft PR, running the apply workflow via Pi SDK with per-task commits, and managing the review loop.

## Requirements

### Requirement: Create draft PR on maintainer apply intent
The agent SHALL create a draft PR when a maintainer comments apply intent ("apply this change", approval of the proposal) on an issue whose proposal is posted. If apply intent arrives before a proposal exists, the agent SHALL run the proposal first and record the pending apply intent so the apply stage follows.

#### Scenario: Draft PR created on apply label
- **WHEN** a maintainer comments "apply this change" on issue #42 whose proposal is posted (no label change involved)
- **THEN** the agent creates a draft PR from branch `issue-42` to the base branch

#### Scenario: Apply intent before proposal
- **GIVEN** issue #42 is labeled `agent` with no proposal posted
- **WHEN** a maintainer comments apply intent
- **THEN** the agent runs the proposal first and records the pending apply intent for the next cycle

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
The agent SHALL monitor pull request comments and reviews from maintainers and rerun the apply workflow only when unprocessed maintainer input requests changes (a `CHANGES_REQUESTED` review or a PR comment). An approval by a maintainer hands off to the archive stage.

#### Scenario: Maintainer requests changes on PR
- **GIVEN** a PR is in review state
- **WHEN** a maintainer comments requesting changes that have not yet been processed
- **THEN** the agent reruns the apply workflow to address the feedback

#### Scenario: Change-requested review revises implementation
- **GIVEN** a PR is in review state
- **WHEN** a maintainer submits a `CHANGES_REQUESTED` review that has not yet been processed
- **THEN** the agent reruns the apply workflow to address the request

#### Scenario: Approval hands off to archive
- **GIVEN** a PR is ready for review
- **WHEN** a maintainer submits an approving review
- **THEN** the agent proceeds to the archive stage instead of rerunning apply

#### Scenario: Already-processed feedback not reprocessed
- **GIVEN** a maintainer's change request has already been addressed
- **WHEN** the agent polls again with no newer maintainer input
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

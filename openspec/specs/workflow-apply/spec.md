# workflow-apply Specification

## Purpose

Handles the change implementation workflow: creating a draft PR, running the apply workflow via Pi SDK with per-task commits, and managing the review loop.

## Requirements

### Requirement: Implementation starts on the existing draft PR
The agent SHALL begin the apply stage on the draft pull request created during the propose phase when a maintainer expresses apply intent on the PR — a conversation comment or an approving review — and the input has not yet been processed. If no PR exists for the branch, the agent SHALL open a draft PR before implementing.

#### Scenario: Apply intent on the PR starts implementation
- **WHEN** a maintainer comments apply intent ("apply this change", "ship it") on the draft PR for issue #42 and the comment has not yet been processed
- **THEN** the agent runs `/openspec-apply-change issue-42` on the existing branch and updates the existing PR

#### Scenario: Approval on a proposal-stage draft is apply intent
- **GIVEN** the draft PR for issue #42 is at the proposal stage (no tasks checked in `tasks.md`)
- **WHEN** a maintainer submits an `APPROVED` review that has not yet been processed
- **THEN** the agent treats it as apply intent and starts implementation on the same PR

#### Scenario: Approval on a ready PR triggers sync and archive
- **GIVEN** the PR for issue #42 is marked ready for review
- **WHEN** a maintainer submits an `APPROVED` review that has not yet been processed
- **THEN** the agent delegates sync and archive, committing the archived artifacts to the branch — it never merges; the human re-approves and merges

#### Scenario: Legacy issue without a PR
- **GIVEN** issue #42 has a posted proposal and no pull request
- **WHEN** a maintainer comments apply intent on the issue
- **THEN** the agent opens a draft PR from branch `issue-42` (title references the issue, body includes "Resolves #42") and then runs the apply workflow

#### Scenario: Apply intent before proposal
- **GIVEN** issue #42 is labeled `agent` with no proposal posted
- **WHEN** a maintainer comments apply intent
- **THEN** the agent runs the proposal first (which opens the draft PR) and records the pending apply intent for the next cycle

#### Scenario: No second PR
- **GIVEN** a draft PR exists for issue #42
- **WHEN** the apply stage runs
- **THEN** the agent commits implementation to the existing branch and never opens another pull request

### Requirement: Run apply workflow via Pi SDK
The agent SHALL use Pi SDK to run `/openspec-apply-change issue-<number>` with instructions to commit each checked-off task.

#### Scenario: Apply workflow commits per task
- **WHEN** the agent runs the apply prompt for issue #42
- **THEN** the Pi session commits each completed task individually with a descriptive message

#### Scenario: Apply workflow pushes after each commit
- **WHEN** the Pi session commits a task
- **THEN** the agent pushes the branch to origin after each commit for resume safety

### Requirement: Mark the PR ready for review when tasks complete
The agent SHALL mark the pull request ready for review when every task in `tasks.md` on the branch is checked and pushed, without creating a checkpoint commit. Marking the PR ready triggers CI on the pull request.

#### Scenario: Ready transition on completed tasks
- **GIVEN** every task in `tasks.md` on branch `issue-42` is checked and pushed
- **WHEN** the manager evaluates issue #42
- **THEN** it marks the PR ready for review and CI runs on the PR

#### Scenario: Approval cleared by implementation pushes
- **GIVEN** a maintainer approved the draft PR for issue #42 and apply started
- **WHEN** implementation commits are pushed to the branch
- **THEN** the approval is cleared because the repository requires review after changes, and the PR stays in draft until tasks complete

### Requirement: CI failures are addressed on the ready PR
The agent SHALL treat failing CI checks on a ready-for-review pull request as feedback and delegate fixes on the same branch and PR.

#### Scenario: Failing checks delegate a fix
- **GIVEN** the PR for issue #42 is ready for review and its CI checks fail
- **WHEN** the manager evaluates issue #42
- **THEN** it delegates implementation fixes on the same branch and PR — never a second PR

### Requirement: Record proposal approval in the change artifacts
The agent SHALL record a maintainer's approval of a proposal-stage draft PR in the change's `proposal.md` under an `## Approval` section and commit the update to the issue branch. The section SHALL start at `status: proposed` and, upon approval, SHALL record `status: accepted`, the approver's login, and the approval date.

#### Scenario: Approval recorded with author and date
- **GIVEN** a maintainer submits an `APPROVED` review on the draft PR for issue #42
- **WHEN** the agent processes the approval as apply intent
- **THEN** it updates `proposal.md`'s `## Approval` section to `status: accepted`, `accepted-by: <login>`, and the approval date, and commits it to branch `issue-42`

#### Scenario: Proposal starts unaccepted
- **WHEN** the proposal artifacts are created
- **THEN** `proposal.md` carries an `## Approval` section with `status: proposed` and no approver

### Requirement: Watch for maintainer feedback during review
The agent SHALL monitor pull request comments and reviews from maintainers and rerun the apply workflow only when unprocessed maintainer input requests changes (a `CHANGES_REQUESTED` review or a PR comment). An approval by a maintainer hands off to the archive stage. Each processed piece of review feedback SHALL be acknowledged with a `:eyes:` reaction on that comment or review, and the response SHALL answer the feedback directly, stating the reason for any decline.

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

#### Scenario: CI failure revises implementation
- **GIVEN** a PR is ready for review and its CI checks fail
- **WHEN** the agent polls
- **THEN** the agent delegates implementation fixes on the same branch and PR

#### Scenario: Already-processed feedback not reprocessed
- **GIVEN** a maintainer's change request has already been addressed
- **WHEN** the agent polls again with no newer maintainer input
- **THEN** the agent does not rerun the apply workflow

#### Scenario: Non-maintainer PR comment ignored
- **GIVEN** a PR is in review state
- **WHEN** a non-maintainer comments on the PR
- **THEN** the agent ignores the comment

#### Scenario: Review comment acknowledged on pickup
- **GIVEN** a maintainer left an unprocessed inline review comment on the PR for issue 42
- **WHEN** the agent picks it up for implementation revision
- **THEN** that comment carries the agent's `:eyes:` reaction and memory records it

#### Scenario: Response answers the review point directly
- **GIVEN** a maintainer review comment asked for a change on the PR for issue 42
- **WHEN** the agent posts its response after revising
- **THEN** the response names the review point it answers and what changed

#### Scenario: Declined review request explained
- **GIVEN** a maintainer review comment requests a change the agent will not make
- **WHEN** the agent responds on the PR
- **THEN** the response states exactly why the request is declined and what it did instead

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

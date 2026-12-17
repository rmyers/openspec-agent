# workflow-propose Specification

## Purpose

Handles the proposal creation workflow: creating a branch, running the proposal via Pi SDK, commenting results, and watching for maintainer feedback.

## Requirements

### Requirement: Create branch for proposal
The agent SHALL create a branch named `issue-<number>` when processing an issue carrying the `agent` label with no proposal posted yet.

#### Scenario: New proposal creates branch
- **WHEN** the agent processes issue #42 with label `agent` and no proposal exists
- **THEN** the agent creates branch `issue-42` from the current HEAD

#### Scenario: Branch already exists
- **GIVEN** branch `issue-42` already exists locally
- **WHEN** the agent processes issue #42
- **THEN** the agent checks out the existing branch instead of creating a new one

### Requirement: Run proposal via Pi SDK
The agent SHALL use Pi SDK to run `openspec propose issue-<number> <message>` with the issue contents.

#### Scenario: Proposal completes successfully
- **WHEN** the agent runs the proposal prompt for issue #42
- **THEN** the Pi session completes and returns the proposal content

#### Scenario: Proposal fails
- **WHEN** the Pi session encounters an error during proposal
- **THEN** the agent logs the error and does not proceed to commenting

### Requirement: Comment proposal on issue
The agent SHALL comment a proposal summary and a link to the draft pull request on the GitHub issue exactly once per proposal, and SHALL NOT re-post the comment when a proposal already exists and no new maintainer feedback requires a response.

#### Scenario: Post proposal comment
- **WHEN** the proposal completes successfully, the draft PR is open, and no proposal comment has been posted yet
- **THEN** the agent posts a comment with the proposal summary, a link to the draft PR, and a reminder that feedback belongs on the PR

#### Scenario: No duplicate comment on re-poll
- **GIVEN** a proposal comment has already been posted for the issue
- **WHEN** the agent polls the issue again with no new maintainer feedback
- **THEN** the agent does not post another comment

#### Scenario: Comment includes next steps reminder
- **WHEN** the agent posts the proposal comment
- **THEN** the comment includes a reminder that feedback belongs on the draft PR — revision feedback or apply intent (for example "apply this change") — no label change is required

### Requirement: Watch for maintainer feedback
The agent SHALL monitor issue comments and pull request comments, inline review comments, and reviews from maintainers and act on unprocessed maintainer input: revision feedback reruns the proposal with the updated context; apply intent ("apply this change", approval of the proposal) hands off to the apply stage; ambiguous intent is recorded with no workflow action.

#### Scenario: Maintainer provides feedback
- **GIVEN** an issue has a posted proposal
- **WHEN** a maintainer comments with feedback that has not yet been processed
- **THEN** the agent reruns the proposal workflow with the updated context

#### Scenario: PR feedback revises the proposal
- **GIVEN** an issue has a posted proposal and an open draft PR
- **WHEN** a maintainer posts revision feedback on the PR — conversation comment, inline review comment, or `CHANGES_REQUESTED` review — that has not yet been processed
- **THEN** the agent reruns the proposal workflow with the updated context and pushes to the same branch

#### Scenario: Apply intent hands off to apply stage
- **GIVEN** an issue has a posted proposal
- **WHEN** a maintainer comments with apply intent that has not yet been processed, on the issue or on the PR
- **THEN** the agent proceeds to the apply stage (implementation on the existing branch and PR) instead of rerunning the proposal

#### Scenario: Already-processed feedback not reprocessed
- **GIVEN** a maintainer comment has already been processed and incorporated into the proposal
- **WHEN** the agent polls again with no newer maintainer comments
- **THEN** the agent does not rerun the proposal workflow

#### Scenario: Non-maintainer comment ignored
- **GIVEN** an issue has a posted proposal
- **WHEN** a non-maintainer comments on the issue or the PR
- **THEN** the agent ignores the comment

### Requirement: Push branch after proposal
The agent SHALL push the proposal branch to the remote repository after commenting.

#### Scenario: Branch pushed after proposal
- **WHEN** the proposal comment is posted
- **THEN** the agent pushes branch `issue-42` to origin

### Requirement: Create draft PR after proposal
The agent SHALL open a draft pull request from branch `issue-<number>` when the proposal artifacts are committed and pushed and no pull request tracks the branch yet.

#### Scenario: Draft PR opened when proposal completes
- **WHEN** the proposal artifacts are committed and pushed for issue #42 and no PR exists for branch `issue-42`
- **THEN** the agent opens a draft PR from `issue-42` to the base branch with a title referencing issue #42 and a body containing the proposal summary, the task checklist, and "Resolves #42"

#### Scenario: No checkpoint commit
- **WHEN** the draft PR is created
- **THEN** the agent makes no `agent-status:` checkpoint commit — the open draft PR and its pushed artifacts are the state record

#### Scenario: Revisions update the same PR
- **GIVEN** a draft PR exists for issue #42
- **WHEN** proposal revision feedback is processed
- **THEN** the agent pushes the revised artifacts to the same branch and updates the existing PR instead of opening another one

### Requirement: Commit state after proposal
The agent SHALL commit the proposal state with an `agent-status:` tag for resume safety.

#### Scenario: State committed after proposal
- **WHEN** the proposal workflow completes
- **THEN** the agent commits with message including `agent-status: proposed`

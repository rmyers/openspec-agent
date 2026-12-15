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
The agent SHALL comment the proposal results and task outline on the GitHub issue exactly once per proposal, and SHALL NOT re-post the comment when a proposal already exists and no new maintainer feedback requires a response.

#### Scenario: Post proposal comment
- **WHEN** the proposal completes successfully and no proposal comment has been posted yet
- **THEN** the agent posts a comment with the proposal content and task outline

#### Scenario: No duplicate comment on re-poll
- **GIVEN** a proposal comment has already been posted for the issue
- **WHEN** the agent polls the issue again with no new maintainer feedback
- **THEN** the agent does not post another comment

#### Scenario: Comment includes next steps reminder
- **WHEN** the agent posts the proposal comment
- **THEN** the comment includes a reminder to review the proposal and comment with apply intent (for example "apply this change") when ready — no label change is required

### Requirement: Watch for maintainer feedback
The agent SHALL monitor issue comments from maintainers and act on unprocessed maintainer input: revision feedback reruns the proposal with the updated context; apply intent ("apply this change", approval of the proposal) hands off to the apply stage; ambiguous intent is recorded with no workflow action.

#### Scenario: Maintainer provides feedback
- **GIVEN** an issue has a posted proposal
- **WHEN** a maintainer comments with feedback that has not yet been processed
- **THEN** the agent reruns the proposal workflow with the updated context

#### Scenario: Apply intent hands off to apply stage
- **GIVEN** an issue has a posted proposal
- **WHEN** a maintainer comments with apply intent that has not yet been processed
- **THEN** the agent proceeds to the apply stage (draft PR and implementation) instead of rerunning the proposal

#### Scenario: Already-processed feedback not reprocessed
- **GIVEN** a maintainer comment has already been processed and incorporated into the proposal
- **WHEN** the agent polls the issue again with no newer maintainer comments
- **THEN** the agent does not rerun the proposal workflow

#### Scenario: Non-maintainer comment ignored
- **GIVEN** an issue has a posted proposal
- **WHEN** a non-maintainer comments on the issue
- **THEN** the agent ignores the comment

### Requirement: Push branch after proposal
The agent SHALL push the proposal branch to the remote repository after commenting.

#### Scenario: Branch pushed after proposal
- **WHEN** the proposal comment is posted
- **THEN** the agent pushes branch `issue-42` to origin

### Requirement: Commit state after proposal
The agent SHALL commit the proposal state with an `agent-status:` tag for resume safety.

#### Scenario: State committed after proposal
- **WHEN** the proposal workflow completes
- **THEN** the agent commits with message including `agent-status: proposed`

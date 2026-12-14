# Spec Delta

## MODIFIED Requirements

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
- **THEN** the comment includes a reminder to review and change label to `agent:apply` when ready

### Requirement: Watch for maintainer feedback
The agent SHALL monitor issue comments from maintainers and rerun the proposal only when unprocessed maintainer feedback is received.

#### Scenario: Maintainer provides feedback
- **GIVEN** an issue has a posted proposal
- **WHEN** a maintainer comments with feedback that has not yet been processed
- **THEN** the agent reruns the proposal workflow with the updated context

#### Scenario: Already-processed feedback not reprocessed
- **GIVEN** a maintainer comment has already been processed and incorporated into the proposal
- **WHEN** the agent polls the issue again with no newer maintainer comments
- **THEN** the agent does not rerun the proposal workflow

#### Scenario: Non-maintainer comment ignored
- **GIVEN** an issue has a posted proposal
- **WHEN** a non-maintainer comments on the issue
- **THEN** the agent ignores the comment

# Spec Delta

## Purpose

Owns the workflow business logic: a manager agent on the small model reads shared memory and fresh GitHub state each poll cycle, decides the best action per issue or none, delegates work to worker sessions, and records outcomes.

## ADDED Requirements

### Requirement: Manager decides actions from memory and GitHub state
Each poll cycle, the manager SHALL evaluate every open agent-labeled issue against shared memory and fresh GitHub data, and SHALL choose one action per issue: delegate work, wait with no action, or record only. It SHALL NOT redo work that memory shows as already done unless new unprocessed input exists.

#### Scenario: Already-proposed issue with no new feedback
- **GIVEN** memory shows a proposal was posted for issue 42 and no maintainer comment has arrived since
- **WHEN** the manager evaluates issue 42
- **THEN** it takes no action

#### Scenario: New feedback triggers work
- **GIVEN** memory shows a proposal was posted for issue 42
- **WHEN** a maintainer has commented since the last processed comment
- **THEN** the manager delegates proposal revision work

#### Scenario: Multiple issues handled independently
- **GIVEN** issues 42 and 43 are both labeled `agent:propose`, one awaiting feedback and one with a new message
- **WHEN** the manager evaluates both
- **THEN** it acts only on issue 43 and leaves issue 42 untouched

### Requirement: Manager delegates work to worker sessions
The manager SHALL delegate issue work to per-issue worker sessions rather than performing workflow operations itself, and SHALL receive each worker's result before deciding the next action.

#### Scenario: Delegation runs a worker
- **WHEN** the manager decides an issue needs proposal work
- **THEN** it invokes a worker session for that issue and receives the result

#### Scenario: Worker failure reported to manager
- **WHEN** a delegated worker session fails
- **THEN** the failure is returned to the manager so it can record the error in memory

### Requirement: Manager records outcomes in memory
After each decision and delegated task, the manager SHALL update shared memory: mark comments as processed, update the workflow phase, and record errors.

#### Scenario: Memory updated after delegation
- **WHEN** the manager delegates work for an issue
- **THEN** memory reflects the delegation and the maintainer comments it consumed

#### Scenario: Error recorded for next cycle
- **WHEN** a delegated task fails
- **THEN** the manager records the error in memory so subsequent cycles account for it

### Requirement: No duplicate issue comments
The manager SHALL NOT post an issue comment for work that memory shows as already posted, unless responding to new unprocessed maintainer feedback.

#### Scenario: No re-comment on re-poll
- **GIVEN** memory shows a proposal comment was posted for issue 42
- **WHEN** the manager evaluates issue 42 with no new maintainer feedback
- **THEN** no comment is posted

#### Scenario: Comment posted in response to new feedback
- **GIVEN** memory shows a proposal comment was posted for issue 42
- **WHEN** a maintainer adds unprocessed feedback
- **THEN** the manager may post an updated comment in response to that feedback

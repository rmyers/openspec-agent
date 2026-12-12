# state-tracking Specification

## Purpose

Tracks workflow state via git commit messages with `agent-status:` tags, enabling resume safety so the agent can recover from failures and continue from the last checkpoint.

## Requirements

### Requirement: Commit state with agent-status tag
The agent SHALL include an `agent-status:` tag in commit messages at each significant workflow step.

#### Scenario: Proposal state committed
- **WHEN** the proposal workflow completes
- **THEN** the commit message includes `agent-status: proposed`

#### Scenario: PR creation state committed
- **WHEN** the draft PR is created
- **THEN** the commit message includes `agent-status: pr-created`

#### Scenario: Task applied state committed
- **WHEN** a task is completed during apply workflow
- **THEN** the commit message includes `agent-status: applied-task-<N>`

#### Scenario: PR ready state committed
- **WHEN** the PR is marked ready for review
- **THEN** the commit message includes `agent-status: pr-ready`

#### Scenario: Archive state committed
- **WHEN** the archive workflow completes
- **THEN** the commit message includes `agent-status: archived`

### Requirement: Read state from latest commit
The agent SHALL read the latest `agent-status:` tag from the branch to determine the resume point.

#### Scenario: Resume from proposed state
- **GIVEN** branch `issue-42` has latest commit with `agent-status: proposed`
- **WHEN** the agent restarts and processes issue #42
- **THEN** the agent resumes from the proposal state (waits for label change or feedback)

#### Scenario: Resume from applied-task state
- **GIVEN** branch `issue-42` has latest commit with `agent-status: applied-task-3`
- **WHEN** the agent restarts and processes issue #42
- **THEN** the agent resumes from task 4 (continues apply workflow)

#### Scenario: Resume from pr-ready state
- **GIVEN** branch `issue-42` has latest commit with `agent-status: pr-ready`
- **WHEN** the agent restarts and processes issue #42
- **THEN** the agent resumes in review mode (watches for maintainer feedback)

### Requirement: Push branch at each state change
The agent SHALL push the branch to origin after each state commit to enable resume from any machine.

#### Scenario: Branch pushed after state commit
- **WHEN** the agent commits a state change
- **THEN** the agent pushes the branch to origin immediately after

#### Scenario: Resume from remote after local loss
- **GIVEN** local branch `issue-42` is lost but remote branch exists
- **WHEN** the agent restarts and processes issue #42
- **THEN** the agent fetches the remote branch and reads the state from the latest commit

### Requirement: State consistency with issue labels
The agent SHALL verify that the git state is consistent with the current issue label and alert if inconsistent.

#### Scenario: State matches label
- **GIVEN** issue #42 has label `agent:apply` and branch state is `agent-status: pr-created`
- **WHEN** the agent processes the issue
- **THEN** the state is consistent and the agent proceeds

#### Scenario: State inconsistent with label
- **GIVEN** issue #42 has label `agent:archive` but branch state is `agent-status: proposed`
- **WHEN** the agent processes the issue
- **THEN** the agent logs a warning about the inconsistency and does not proceed automatically

# issue-polling Specification

## Purpose

Polls GitHub for issues with agent labels and filters by maintainer authorization to determine which issues the agent should process.

## Requirements

### Requirement: Poll GitHub for agent-labeled issues
The agent SHALL poll the configured GitHub repository at regular intervals, collecting minimal evidence (ids, authors, timestamps, labels, states, review decisions, shas) for issues carrying the `agent` label — legacy `agent:*` labels remain in scope — and SHALL fetch full issue details including comments only when the evidence diff indicates new input. Workflow phase SHALL be derived from memory and GitHub state, never from label values.

#### Scenario: Discover new proposal issue
- **WHEN** an issue exists with label `agent` (or a legacy `agent:*` label) and the evidence diff shows it as new input
- **THEN** the agent runs a manager cycle that fetches the issue details including number, title, labels, and comments

#### Scenario: Discover label change to apply
- **GIVEN** an issue's agent labels change in a way that affects its scope (the `agent` label added or removed)
- **WHEN** the evidence diff detects the in-scope change
- **THEN** a manager cycle runs and derives the phase from memory and GitHub state, not from the label values

#### Scenario: Discover label change to archive
- **GIVEN** a legacy `agent:archive` label appears or disappears on an issue
- **WHEN** the evidence diff detects the in-scope change
- **THEN** a manager cycle runs; archive is triggered by maintainer PR approval, not by the label

#### Scenario: Idle poll fetches evidence only
- **GIVEN** no new maintainer comments, review decision changes, pull request state changes, PR replacements, issue additions or removals, or manager signals exist since the previous poll
- **WHEN** the agent polls
- **THEN** it starts no manager session and fetches no full issue details

### Requirement: Filter issues by maintainer authorization
The agent SHALL only process issues where the label was applied by a user in the configured maintainer list.

#### Scenario: Issue labeled by maintainer
- **GIVEN** the maintainer list includes "alice" and "bob"
- **WHEN** user "alice" applies label `agent:propose` to an issue
- **THEN** the agent processes the issue

#### Scenario: Issue labeled by non-maintainer
- **GIVEN** the maintainer list includes "alice" and "bob"
- **WHEN** user "charlie" applies label `agent:propose` to an issue
- **THEN** the agent ignores the issue

#### Scenario: Comment from non-maintainer
- **GIVEN** an issue is being processed by the agent
- **WHEN** user "charlie" (not in maintainer list) comments on the issue
- **THEN** the agent ignores the comment

### Requirement: Resume detection from existing branches
The agent SHALL detect existing work by comparing local branches against open issues with agent labels.

#### Scenario: Resume from existing branch
- **GIVEN** a local branch `issue-42` exists
- **WHEN** the agent polls and finds issue #42 with an active agent label
- **THEN** the agent checks out the branch and reads the latest `agent-status:` commit to determine resume point

#### Scenario: Clean up orphaned branches
- **GIVEN** a local branch `issue-42` exists
- **WHEN** the remote branch no longer exists (PR merged and branch deleted)
- **THEN** the agent deletes the local branch and session directory

### Requirement: Poll interval configuration
The agent SHALL poll GitHub at a configurable interval (default 60 seconds).

#### Scenario: Custom poll interval
- **GIVEN** poll interval is configured to 30 seconds
- **WHEN** the agent completes a poll cycle
- **THEN** the agent waits 30 seconds before the next poll

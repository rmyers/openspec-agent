# Spec Delta

## MODIFIED Requirements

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

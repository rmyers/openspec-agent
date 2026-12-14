# Spec Delta

## MODIFIED Requirements

### Requirement: Poll GitHub for agent-labeled issues
The agent SHALL poll the configured GitHub repository at regular intervals, collecting minimal evidence (issue numbers, label names, comment ids with authors and timestamps, pull request states, branch shas) through a field-selected query, and SHALL fetch full issue details including comments only when the evidence diff indicates new input that warrants a manager cycle.

#### Scenario: Discover new proposal issue
- **WHEN** an issue exists with label `agent:propose` and the evidence diff shows it as new input
- **THEN** the agent runs a manager cycle that fetches the issue details including number, title, labels, and comments

#### Scenario: Discover label change to apply
- **WHEN** an issue transitions from `agent:propose` to `agent:apply`
- **THEN** the label change appears in the evidence diff and fires a manager cycle

#### Scenario: Discover label change to archive
- **WHEN** an issue transitions to `agent:archive`
- **THEN** the label change appears in the evidence diff and fires a manager cycle

#### Scenario: Idle poll fetches evidence only
- **GIVEN** no new maintainer comments, label changes, issue additions or removals, pull request state changes, or manager signals exist since the previous poll
- **WHEN** the agent polls
- **THEN** it starts no manager session and fetches no full issue details

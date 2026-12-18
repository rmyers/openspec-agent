# Spec Delta

## MODIFIED Requirements

### Requirement: Memory file tracks all open issues
The system SHALL maintain a single global memory file with one entry per open issue carrying an agent label. Each entry SHALL record the workflow phase, the last processed maintainer comment, the identifiers of comments and reviews the agent has already acknowledged with a reaction, pending work, and the last error.

#### Scenario: Entry created for new issue
- **WHEN** the manager encounters an open issue with an agent label that has no memory entry
- **THEN** a new entry is created for that issue

#### Scenario: Entry updated after work
- **WHEN** delegated work for an issue completes
- **THEN** the issue's entry reflects the new phase and the comments it processed

#### Scenario: Entry records reacted identifiers
- **WHEN** the agent acknowledges maintainer comment 501 on issue 42 with a reaction
- **THEN** the entry for issue 42 records comment 501 as reacted so later cycles do not repeat it

#### Scenario: Missing reaction state does not fabricate one
- **GIVEN** an issue entry has no record of reacted comments
- **WHEN** the manager evaluates the issue
- **THEN** it treats reaction state as unknown rather than assuming comments were already acknowledged

# Spec Delta

## ADDED Requirements

### Requirement: Compact session at stage completion
The agent SHALL compact an issue's Pi session when a workflow stage that leaves the session alive for later stages completes, using stage-specific summary instructions, before disposing the session.

#### Scenario: Propose stage completion triggers compaction
- **WHEN** the propose workflow prompt completes for issue #42
- **THEN** the agent calls `session.compact()` with propose-stage instructions before disposing the session

#### Scenario: Apply stage completion triggers compaction
- **WHEN** the apply workflow prompt completes for issue #42
- **THEN** the agent calls `session.compact()` with apply-stage instructions before disposing the session

#### Scenario: Compaction failure does not block the workflow
- **GIVEN** the compaction LLM call fails at stage completion
- **WHEN** the agent finishes processing the issue
- **THEN** the agent logs the compaction failure and still commits state and pushes the branch

#### Scenario: Archive stage does not compact
- **WHEN** the archive workflow completes for issue #42
- **THEN** the agent deletes the session directory without compacting, because the session is not reused

#### Scenario: Compaction requests carry issue attribution
- **GIVEN** the agent is processing issue #42
- **WHEN** a stage-completion compaction sends its summary request through the proxy
- **THEN** the request includes issue attribution for issue 42

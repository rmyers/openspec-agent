# pi-session-management Delta

## MODIFIED Requirements

### Requirement: Delegation tool runs worker sessions
The agent SHALL provide the manager session a delegation tool that runs a per-issue worker session with the delegated task prompt and returns the worker's result or failure to the manager. Because the worker session carries the issue's prior-stage context (see Worker sessions resume the issue's persisted session), the manager's task prompt SHALL state the new instruction and any unprocessed maintainer feedback verbatim and SHALL NOT restate issue content, branch conventions, or workflow instructions the worker already carries or is given by its own system prompt.

#### Scenario: Delegation creates and runs a worker
- **WHEN** the manager invokes the delegation tool for issue 42 with a task prompt
- **THEN** a worker session for issue 42 runs the prompt and its result is returned to the manager

#### Scenario: Task prompt does not restate carried context
- **GIVEN** issue 42 has completed a propose stage whose session was compacted
- **WHEN** the manager delegates the apply stage for issue 42
- **THEN** the task prompt states the apply instruction and carries no re-narration of the proposal, issue body, or branch conventions beyond what the new instruction requires

#### Scenario: Worker failure returned to manager
- **WHEN** the delegated worker session errors
- **THEN** the delegation tool returns the failure to the manager instead of raising it into the manager's loop

### Requirement: Create Pi session per issue
The agent SHALL keep a Pi.dev SDK session for each issue it processes, with session state persisted in `.pi/sessions/<issue-number>/`. Each delegated task for an issue SHALL continue the issue's most recent persisted session rather than starting a blank one; a new session SHALL be started only when the issue has no persisted session.

#### Scenario: New issue triggers session creation
- **WHEN** the agent first processes an issue that has no session in `.pi/sessions/<issue-number>/`
- **THEN** the agent starts a new session and stores it in `.pi/sessions/<issue-number>/`

#### Scenario: Session persists across restarts
- **GIVEN** a session exists in `.pi/sessions/42/`
- **WHEN** the agent process restarts
- **THEN** the next delegated task for issue 42 continues the most recent persisted session from `.pi/sessions/42/`

#### Scenario: Later stage continues the compacted session
- **GIVEN** issue 42's propose stage completed and its session was compacted
- **WHEN** the apply stage is delegated for issue 42
- **THEN** the worker session starts from the compacted session history, not a blank session

## ADDED Requirements

### Requirement: Stage compaction summary reaches the next stage
The agent SHALL compact an issue's session at stage completion such that the next delegated task for that issue observes the compaction summary as its context, so later stages and review-loop reruns start from a focused summary instead of the full prior transcript.

#### Scenario: Apply stage sees the propose summary
- **WHEN** the apply stage is delegated after a compacted propose stage
- **THEN** the worker's context for the apply stage contains the propose-stage summary and not the full propose transcript

#### Scenario: Review-loop rerun sees prior work
- **GIVEN** issue 42's apply stage ran once and was compacted
- **WHEN** a PR change request delegates another implementation revision for issue 42
- **THEN** that revision runs in the continued session with the compaction summary of the prior run

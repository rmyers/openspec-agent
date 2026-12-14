# Spec Delta

## ADDED Requirements

### Requirement: Manager session runs on the small model
The agent SHALL run the manager session with the small model (`SMALL_MODEL_NAME`), falling back to `MODEL_NAME` when the small model is not configured.

#### Scenario: Small model configured
- **GIVEN** `SMALL_MODEL_NAME` is set
- **WHEN** the agent starts the manager session
- **THEN** the manager session runs with the small model

#### Scenario: Fallback to main model
- **GIVEN** `SMALL_MODEL_NAME` is not set
- **WHEN** the agent starts the manager session
- **THEN** the manager session runs with `MODEL_NAME`

### Requirement: Delegation tool runs worker sessions
The agent SHALL provide the manager session a delegation tool that creates a per-issue worker session, passes it a task prompt and issue context, runs it to completion, and returns the worker's result or failure to the manager.

#### Scenario: Delegation creates and runs a worker
- **WHEN** the manager invokes the delegation tool for issue 42 with a task prompt
- **THEN** a worker session for issue 42 runs the prompt and its result is returned to the manager

#### Scenario: Worker failure returned to manager
- **WHEN** the delegated worker session errors
- **THEN** the delegation tool returns the failure to the manager instead of raising it into the manager's loop

## MODIFIED Requirements

### Requirement: Run Pi prompts for workflow operations
The agent SHALL execute OpenSpec workflows via Pi SDK `session.prompt()` on per-issue worker sessions, with prompts issued by the manager agent through delegation rather than by hardcoded loop branching.

#### Scenario: Run proposal workflow
- **WHEN** the manager delegates proposal work for an issue with label `agent:propose`
- **THEN** the worker session runs `openspec propose issue-<number> <issue-content>` and waits for completion

#### Scenario: Run apply workflow
- **WHEN** the manager delegates implementation work for an issue with label `agent:apply`
- **THEN** the worker session runs `/openspec-apply-change issue-<number>` with instructions to commit each task

#### Scenario: Run archive workflow
- **WHEN** the manager delegates archiving work for an issue with label `agent:archive`
- **THEN** the worker session runs `/openspec-archive-change issue-<number>` to merge and archive

### Requirement: Tag session requests with issue attribution
The agent SHALL attach the issue number as request attribution to the provider API requests its per-issue worker sessions send through the proxy, so upstream traffic can be attributed to the issue being processed. Requests from the global manager session SHALL NOT carry issue attribution.

#### Scenario: Requests carry issue number
- **GIVEN** the agent is processing issue 42
- **WHEN** the worker session for issue 42 sends a provider API request through the proxy
- **THEN** the request includes issue attribution for issue 42

#### Scenario: Attribution matches the active issue
- **GIVEN** the agent processes issues one at a time
- **WHEN** the worker session for issue 43 sends a provider API request through the proxy
- **THEN** the attribution references issue 43, not any previously processed issue

#### Scenario: Manager requests unattributed
- **WHEN** the manager session sends a provider API request through the proxy
- **THEN** the request carries no issue attribution

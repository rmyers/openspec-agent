# pi-session-management Specification

## Purpose

Manages Pi.dev SDK sessions per issue with persistence in `.pi/sessions/`, enabling the agent to run LLM-powered workflows for proposal creation, change implementation, and spec archiving.

## Requirements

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
The agent SHALL provide the manager session a delegation tool that runs a per-issue worker session with the delegated task prompt and returns the worker's result or failure to the manager. The manager's task prompt SHALL state the new instruction and any unprocessed maintainer feedback verbatim, and SHALL NOT restate issue content, branch conventions, or workflow instructions the worker carries from its continued session or its own system prompt.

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

### Requirement: Session isolation per issue
Each issue SHALL have its own isolated Pi session that does not share state with other issues.

#### Scenario: Multiple issues in parallel
- **GIVEN** issues #42 and #43 are both being processed
- **WHEN** the agent creates sessions for both issues
- **THEN** each session has independent conversation history, model state, and tool context

### Requirement: Session cleanup after completion
The manager SHALL delete the session directory and the local issue branch when an issue's PR is merged or closed without merging, so out-of-date storage does not fill the disk. The manager SHALL decide what to clean up and how itself.

#### Scenario: PR merged triggers cleanup
- **WHEN** the PR for issue #42 is merged
- **THEN** the manager deletes local branch `issue-42` and `.pi/sessions/42/`

#### Scenario: PR closed without merge
- **WHEN** the PR for issue #42 is closed without merging
- **THEN** the manager deletes local branch `issue-42` and `.pi/sessions/42/`

### Requirement: Configure Pi to use proxy endpoint
The agent SHALL configure Pi SDK to route LLM API requests through the proxy service instead of directly to the provider.

#### Scenario: Pi uses proxy for model API
- **GIVEN** the proxy service runs at `http://proxy:8080`
- **WHEN** the agent creates a Pi session
- **THEN** the session's model configuration points to the proxy endpoint for API requests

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

### Requirement: Stage compaction summary reaches the next stage
The agent SHALL compact an issue's session at stage completion such that the next delegated task for that issue observes the compaction summary as its context, so later stages and review-loop reruns start from a focused summary instead of the full prior transcript.

#### Scenario: Apply stage sees the propose summary
- **WHEN** the apply stage is delegated after a compacted propose stage
- **THEN** the worker's context for the apply stage contains the propose-stage summary and not the full propose transcript

#### Scenario: Review-loop rerun sees prior work
- **GIVEN** issue 42's apply stage ran once and was compacted
- **WHEN** a PR change request delegates another implementation revision for issue 42
- **THEN** that revision runs in the continued session with the compaction summary of the prior run

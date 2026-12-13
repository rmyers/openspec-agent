# pi-session-management Specification

## Purpose

Manages Pi.dev SDK sessions per issue with persistence in `.pi/sessions/`, enabling the agent to run LLM-powered workflows for proposal creation, change implementation, and spec archiving.

## Requirements

### Requirement: Create Pi session per issue
The agent SHALL create a Pi.dev SDK session for each issue it processes, with session state persisted in `.pi/sessions/<issue-number>/`.

#### Scenario: New issue triggers session creation
- **WHEN** the agent discovers a new issue with label `agent:propose`
- **THEN** the agent creates a Pi session and stores it in `.pi/sessions/<issue-number>/`

#### Scenario: Session persists across restarts
- **GIVEN** a session exists in `.pi/sessions/42/`
- **WHEN** the agent process restarts
- **THEN** the agent can restore and continue the session from persisted state

### Requirement: Run Pi prompts for workflow operations
The agent SHALL use Pi SDK `session.prompt()` to execute OpenSpec workflows via the LLM.

#### Scenario: Run proposal workflow
- **WHEN** processing an issue with label `agent:propose`
- **THEN** the agent calls `session.prompt("openspec propose issue-<number> <issue-content>")` and waits for completion

#### Scenario: Run apply workflow
- **WHEN** processing an issue with label `agent:apply`
- **THEN** the agent calls `session.prompt("/openspec-apply-change issue-<number>")` with instructions to commit each task

#### Scenario: Run archive workflow
- **WHEN** processing an issue with label `agent:archive`
- **THEN** the agent calls `session.prompt("/openspec-archive-change issue-<number>")` to merge and archive

### Requirement: Session isolation per issue
Each issue SHALL have its own isolated Pi session that does not share state with other issues.

#### Scenario: Multiple issues in parallel
- **GIVEN** issues #42 and #43 are both being processed
- **WHEN** the agent creates sessions for both issues
- **THEN** each session has independent conversation history, model state, and tool context

### Requirement: Session cleanup after completion
The agent SHALL delete the session directory when an issue's PR is merged or closed.

#### Scenario: PR merged triggers cleanup
- **WHEN** the PR for issue #42 is merged
- **THEN** the agent deletes `.pi/sessions/42/` and the local branch `issue-42`

#### Scenario: PR closed without merge
- **WHEN** the PR for issue #42 is closed without merging
- **THEN** the agent deletes `.pi/sessions/42/` and the local branch `issue-42`

### Requirement: Configure Pi to use proxy endpoint
The agent SHALL configure Pi SDK to route LLM API requests through the proxy service instead of directly to the provider.

#### Scenario: Pi uses proxy for model API
- **GIVEN** the proxy service runs at `http://proxy:8080`
- **WHEN** the agent creates a Pi session
- **THEN** the session's model configuration points to the proxy endpoint for API requests

### Requirement: Tag session requests with issue attribution
The agent SHALL attach the issue number as request attribution to the provider API requests its Pi SDK sessions send through the proxy, so upstream traffic can be attributed to the issue being processed.

#### Scenario: Requests carry issue number
- **GIVEN** the agent is processing issue 42
- **WHEN** the session for issue 42 sends a provider API request through the proxy
- **THEN** the request includes issue attribution for issue 42

#### Scenario: Attribution matches the active issue
- **GIVEN** the agent processes issues one at a time
- **WHEN** the session for issue 43 sends a provider API request through the proxy
- **THEN** the attribution references issue 43, not any previously processed issue

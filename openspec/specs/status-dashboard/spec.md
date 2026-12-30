# status-dashboard Specification

## Purpose

Serves a read-only status view of the agent — last poll time, current poll interval, active issues, and recent activity — from a standalone dashboard container that reads the agent's persisted state files and never imports or modifies agent code.

## Requirements

### Requirement: Standalone status dashboard container
The system SHALL provide a status dashboard served by its own container, separate from the agent polling loop, using vanilla JS with minimal dependencies (`express` is acceptable). The dashboard SHALL be read-only: it displays agent status and SHALL NOT modify agent state or import agent code.

#### Scenario: Viewing agent status
- **GIVEN** the dashboard container is running
- **WHEN** an operator opens the dashboard URL
- **THEN** it displays the current agent status — last poll time, poll interval, active issues, and recent activity — without requiring a page reload of agent code

#### Scenario: Dashboard isolation from the agent loop
- **WHEN** the dashboard container starts or stops
- **THEN** the agent's polling loop is unaffected, because the dashboard runs in a separate container and does not participate in the agent loop

### Requirement: Read-only status contract
The dashboard SHALL present status derived from the agent's persisted state files, and SHALL NOT expose write operations, credentials, or session secrets.

#### Scenario: No state mutation from the dashboard
- **GIVEN** an operator views the dashboard
- **WHEN** the dashboard renders
- **THEN** no agent state file is written, because the dashboard only reads status

### Requirement: flags.json controls polling features and frequency
The polling agent SHALL read a `flags.json` file first, before any other work in each cycle, to determine which features to enable and whether to adjust the poll frequency. A missing or malformed file SHALL fall back to defaults without wedging the agent.

#### Scenario: Feature disabled via flags
- **GIVEN** `flags.json` disables a feature
- **WHEN** the next poll cycle runs
- **THEN** the polling agent skips that feature entirely

#### Scenario: Polling turned off via flags
- **GIVEN** `flags.json` sets the poll frequency to off
- **WHEN** the next cycle would start
- **THEN** the polling agent does not poll, and the setting is re-read on the next change to the file

#### Scenario: Missing or malformed flags file
- **GIVEN** `flags.json` is absent or unparsable
- **WHEN** the polling agent reads it
- **THEN** the agent logs a warning and continues with default flags and the default poll interval

### Requirement: Dashboard requires a typed password
The dashboard SHALL require password authentication before serving any content: every route — the static console, `GET /api/status`, and the login endpoint — SHALL be gated so that unauthenticated requests receive no agent state. The expected password SHALL be read from a `DASHBOARD_PASSWORD` environment variable and verified with a timing-safe comparison. The password SHALL never be logged, placed in a URL, or returned by any endpoint.

#### Scenario: Unauthenticated request is rejected
- **GIVEN** the dashboard container is running with `DASHBOARD_PASSWORD` configured
- **WHEN** a client requests the console page or `GET /api/status` without a valid session
- **THEN** the server returns an authentication error and exposes no agent state

#### Scenario: Typed password grants access
- **GIVEN** an operator opens the dashboard console
- **WHEN** the operator types the configured password and submits it
- **THEN** the server verifies it with a timing-safe comparison and issues an HttpOnly session cookie, after which the console and status API are served

#### Scenario: Wrong password is rejected
- **WHEN** an operator submits a password that does not match `DASHBOARD_PASSWORD`
- **THEN** the server rejects the login and the dashboard remains gated

#### Scenario: Missing password fails closed
- **GIVEN** `DASHBOARD_PASSWORD` is missing or empty
- **WHEN** any client requests any dashboard route
- **THEN** the server serves no content and returns a failure status, rather than running open

# Spec Delta

## ADDED Requirements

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

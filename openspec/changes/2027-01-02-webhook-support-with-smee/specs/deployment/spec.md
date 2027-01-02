# Spec Delta

## MODIFIED Requirements

### Requirement: Configurable via environment variables
The system SHALL be configurable via environment variables for GitHub
repository owner/name, maintainer list, poll interval, proxy endpoints, and
webhook intake (`SMEE_URL` for the smee tunnel endpoint and `WEBHOOK_SECRET`
for signature validation). The webhook variables SHALL be optional: when
absent, the agent runs on polling alone. The default `POLL_INTERVAL` SHALL be
3600000 ms (hourly).

#### Scenario: Configuration via env vars
- **GIVEN** environment variables `GITHUB_OWNER`, `GITHUB_REPO`, `MAINTAINERS`,
  `POLL_INTERVAL`, `SMEE_URL`, and `WEBHOOK_SECRET` are set
- **WHEN** the agent container starts
- **THEN** the agent uses these values for configuration, including the
  webhook listener

#### Scenario: Missing required config fails startup
- **GIVEN** a required environment variable is not set
- **WHEN** the container starts
- **THEN** the container fails to start with a clear error message

#### Scenario: Missing webhook config runs polling-only
- **GIVEN** `SMEE_URL` or `WEBHOOK_SECRET` is not set
- **WHEN** the container starts
- **THEN** the agent starts successfully without a webhook listener
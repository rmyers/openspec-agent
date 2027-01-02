# Spec Delta

## MODIFIED Requirements

### Requirement: Configurable via environment variables
The system SHALL be configurable via environment variables for GitHub
repository owner/name, maintainer list, poll interval, and proxy endpoints.
Webhook intake and feature-flag settings SHALL NOT require new environment
variables: they are set in the repo-root `openspec-agent.json` config file
(see `polling-flags`), so end users can configure them by editing the
repository. The default `POLL_INTERVAL` SHALL be 3600000 ms (hourly).

#### Scenario: Configuration via env vars
- **GIVEN** environment variables `GITHUB_OWNER`, `GITHUB_REPO`, `MAINTAINERS`,
  and `POLL_INTERVAL` are set
- **WHEN** the agent container starts
- **THEN** the agent uses these values for configuration

#### Scenario: Missing required config fails startup
- **GIVEN** a required environment variable is not set
- **WHEN** the container starts
- **THEN** the container fails to start with a clear error message

#### Scenario: Webhook configured without env vars
- **GIVEN** no webhook-related environment variables are set and the
  repo-root `openspec-agent.json` contains a complete `webhook` section
- **WHEN** the agent container starts
- **THEN** the webhook listener starts from the config file alone

#### Scenario: Missing webhook config runs polling-only
- **GIVEN** the repo-root `openspec-agent.json` has no `webhook` section or it
  is incomplete
- **WHEN** the container starts
- **THEN** the agent starts successfully without a webhook listener

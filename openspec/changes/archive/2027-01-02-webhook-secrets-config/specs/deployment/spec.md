# Spec Delta

## MODIFIED Requirements

### Requirement: Configurable via environment variables
The system SHALL be configurable via environment variables for GitHub
repository owner/name, maintainer list, poll interval, proxy endpoints, and
webhook intake (`WEBHOOK_SMEE_URL`, `WEBHOOK_SECRET`). The webhook secret
SHALL be provided through the deployment environment and SHALL NOT be
committed to the repository. Feature-flag and poll-frequency overrides
remain in the repo-root `openspec-agent.json` config file (see
`polling-flags`). The default `POLL_INTERVAL` SHALL be 3600000 ms (hourly).

#### Scenario: Configuration via env vars
- **GIVEN** environment variables `GITHUB_OWNER`, `GITHUB_REPO`, `MAINTAINERS`,
  and `POLL_INTERVAL` are set
- **WHEN** the agent container starts
- **THEN** the agent uses these values for configuration

#### Scenario: Webhook configured via env vars
- **GIVEN** `WEBHOOK_SMEE_URL` and `WEBHOOK_SECRET` are set in the container
  environment
- **WHEN** the agent container starts
- **THEN** the webhook listener starts from the environment, with no webhook
  values in any file

#### Scenario: Missing required config fails startup
- **GIVEN** a required environment variable is not set
- **WHEN** the container starts
- **THEN** the container fails to start with a clear error message

#### Scenario: Webhook configured without env vars
- **GIVEN** a deployment that previously configured webhooks in
  `openspec-agent.json` has not set `WEBHOOK_SMEE_URL` or `WEBHOOK_SECRET`
- **WHEN** the agent container starts
- **THEN** the agent starts successfully without a webhook listener and logs
  the migration warning from the leftover config section

#### Scenario: Missing webhook config runs polling-only
- **GIVEN** `WEBHOOK_SMEE_URL` or `WEBHOOK_SECRET` is not set or is empty
- **WHEN** the container starts
- **THEN** the agent starts successfully without a webhook listener
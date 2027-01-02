# Spec Delta

## REMOVED Requirements

### Requirement: flags.json is the single control surface for polling behavior
**Reason**: The control surface is renamed and relocated: `flags.json` in the
sessions directory is replaced by `openspec-agent.json` at the repository
root, extended with webhook intake settings, so end users can configure
flags and webhooks by editing a single file in the repo.
**Migration**: The replacement requirement "openspec-agent.json is the single
control surface for polling and webhook behavior" below covers the new
behavior; the file content structure (`features`, `pollIntervalMs`) is
unchanged and gains a `webhook` section.

## ADDED Requirements

### Requirement: openspec-agent.json is the single control surface for polling and webhook behavior
The system SHALL treat `openspec-agent.json` at the repository root as the
single control surface for polling and webhook behavior: feature
enable/disable flags, poll frequency overrides, and webhook intake settings
(`webhook.smeeUrl`, `webhook.webhookSecret`), read by the polling agent at
the top of each cycle before any other work. End users SHALL be able to set
these values by editing the file, with no environment variables required.

#### Scenario: Flags read before each cycle
- **GIVEN** the polling agent is about to run a cycle
- **WHEN** the cycle starts
- **THEN** the agent reads the repo-root `openspec-agent.json` first and
  applies its feature, frequency, and webhook settings before collecting
  evidence

#### Scenario: Frequency override applied
- **GIVEN** `openspec-agent.json` specifies a poll frequency in milliseconds
- **WHEN** the next cycle is scheduled
- **THEN** the agent waits the overridden interval instead of the default
  `POLL_INTERVAL`

#### Scenario: Webhook settings read from the config file
- **GIVEN** `openspec-agent.json` at the repository root contains a `webhook`
  section with `smeeUrl` and `webhookSecret`
- **WHEN** the agent starts or reads flags
- **THEN** the webhook listener is configured from the file, with no
  environment variables involved

#### Scenario: Missing file falls back to defaults
- **GIVEN** the repository root has no `openspec-agent.json`, or it is
  malformed
- **WHEN** the agent starts
- **THEN** it logs a warning and runs with default flags (all features on,
  configured poll interval) and no webhook listener

### Requirement: Webhook feature flag
The system SHALL support a `webhook` feature flag in the repo-root
`openspec-agent.json` config file (default on). When the flag is off, the
webhook listener SHALL NOT run and incoming deliveries SHALL be ignored,
leaving the agent on the polling loop; the flag SHALL be re-read each cycle
like existing flags so it can be toggled without a restart.

#### Scenario: Webhook flag disabled
- **GIVEN** `openspec-agent.json` sets the `webhook` feature to off
- **WHEN** the next cycle is read
- **THEN** the agent stops acting on webhook deliveries and continues polling

#### Scenario: Flag defaults to on
- **GIVEN** `openspec-agent.json` does not mention the `webhook` feature
- **WHEN** the agent starts with webhook configuration present
- **THEN** the webhook listener runs

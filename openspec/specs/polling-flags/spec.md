# polling-flags Specification

## Purpose

Defines `openspec-agent.json` at the repository root as the single control
surface for polling and webhook behavior: feature enable/disable flags, poll
frequency overrides, and webhook intake settings, read by the polling agent
at the top of each cycle before any other work, with safe fallback to
defaults when the file is missing or malformed.

## Requirements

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

### Requirement: openspec-agent.json is the control surface for feature flags and poll frequency
The system SHALL treat `openspec-agent.json` at the repository root as the
control surface for feature enable/disable flags and poll frequency
overrides, read by the polling agent at the top of each cycle before any
other work. The file SHALL NOT carry webhook intake settings: those come
from the `WEBHOOK_SMEE_URL` and `WEBHOOK_SECRET` environment variables (see
`webhook-intake`).

#### Scenario: Flags read before each cycle
- **GIVEN** the polling agent is about to run a cycle
- **WHEN** the cycle starts
- **THEN** the agent reads the repo-root `openspec-agent.json` first and
  applies its feature and frequency settings before collecting evidence

#### Scenario: Frequency override applied
- **GIVEN** `openspec-agent.json` specifies a poll frequency in milliseconds
- **WHEN** the next cycle is scheduled
- **THEN** the agent waits the overridden interval instead of the default
  `POLL_INTERVAL`

#### Scenario: Missing file falls back to defaults
- **GIVEN** the repository root has no `openspec-agent.json`, or it is
  malformed
- **WHEN** the agent starts
- **THEN** it logs a warning and runs with default flags (all features on,
  configured poll interval) and no webhook listener

### Requirement: Leftover webhook section ignored with a migration warning
A `webhook` section present in `openspec-agent.json` SHALL be ignored with a
warning naming `WEBHOOK_SMEE_URL` and `WEBHOOK_SECRET` as the replacement
location, so an outdated file degrades to polling-only with a clear message
instead of failing.

#### Scenario: Leftover webhook section ignored
- **GIVEN** `openspec-agent.json` still contains a `webhook` section from
  the previous configuration layout
- **WHEN** the agent reads the file
- **THEN** the agent logs a warning naming `WEBHOOK_SMEE_URL` and
  `WEBHOOK_SECRET` and ignores the section, continuing with the file's
  remaining settings

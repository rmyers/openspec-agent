# Spec Delta

## ADDED Requirements

### Requirement: Webhook feature flag
The system SHALL support a `webhook` feature flag in `flags.json` (default
on). When the flag is off, the webhook listener SHALL NOT run and incoming
deliveries SHALL be ignored, leaving the agent on the polling loop; the flag
SHALL be re-read each cycle like existing flags so it can be toggled without
a restart.

#### Scenario: Webhook flag disabled
- **GIVEN** `flags.json` sets the `webhook` feature to off
- **WHEN** the next cycle is read
- **THEN** the agent stops acting on webhook deliveries and continues polling

#### Scenario: Flag defaults to on
- **GIVEN** `flags.json` does not mention the `webhook` feature
- **WHEN** the agent starts with webhook configuration present
- **THEN** the webhook listener runs
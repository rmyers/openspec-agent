# polling-flags Specification

## Purpose

Defines `flags.json` as the single control surface for polling behavior: feature enable/disable flags and poll frequency overrides, read by the polling agent at the top of each cycle before any other work, with safe fallback to defaults when the file is missing or malformed.

## Requirements

### Requirement: flags.json is the single control surface for polling behavior
The system SHALL treat `flags.json` as the single control surface for polling behavior: feature enable/disable flags and poll frequency overrides, read by the polling agent at the top of each cycle before any other work.

#### Scenario: Flags read before each cycle
- **GIVEN** the polling agent is about to run a cycle
- **WHEN** the cycle starts
- **THEN** the agent reads `flags.json` first and applies its feature and frequency settings before collecting evidence

#### Scenario: Frequency override applied
- **GIVEN** `flags.json` specifies a poll frequency in milliseconds
- **WHEN** the next cycle is scheduled
- **THEN** the agent waits the overridden interval instead of the default `POLL_INTERVAL`

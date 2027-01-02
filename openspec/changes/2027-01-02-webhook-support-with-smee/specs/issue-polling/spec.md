# Spec Delta

## MODIFIED Requirements

### Requirement: Poll interval configuration
The agent SHALL poll GitHub at a configurable interval, with the default
reduced to hourly (3600000 ms) now that webhook events provide real-time
updates: the agent SHALL poll once at startup and then at each configured
interval as a reconciliation safety net. A valid webhook delivery SHALL
trigger an immediate poll in addition to the schedule.

#### Scenario: Custom poll interval
- **GIVEN** poll interval is configured to 30 minutes
- **WHEN** the agent completes a poll cycle
- **THEN** the agent waits 30 minutes before the next scheduled poll

#### Scenario: Startup poll then hourly reconciliation
- **GIVEN** `POLL_INTERVAL` is unset (default 3600000 ms)
- **WHEN** the agent starts
- **THEN** it polls once immediately and then once per hour thereafter

#### Scenario: Webhook short-circuits the schedule
- **GIVEN** the agent is between scheduled polls
- **WHEN** a valid authorized webhook delivery arrives
- **THEN** the agent polls immediately without waiting for the next interval

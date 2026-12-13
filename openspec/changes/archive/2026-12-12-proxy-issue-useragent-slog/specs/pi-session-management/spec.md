# Spec Delta

## ADDED Requirements

### Requirement: Tag session requests with issue attribution
The agent SHALL attach the issue number as request attribution to the provider API requests its Pi SDK sessions send through the proxy, so upstream traffic can be attributed to the issue being processed.

#### Scenario: Requests carry issue number
- **GIVEN** the agent is processing issue 42
- **WHEN** the session for issue 42 sends a provider API request through the proxy
- **THEN** the request includes issue attribution for issue 42

#### Scenario: Attribution matches the active issue
- **GIVEN** the agent processes issues one at a time
- **WHEN** the session for issue 43 sends a provider API request through the proxy
- **THEN** the attribution references issue 43, not any previously processed issue

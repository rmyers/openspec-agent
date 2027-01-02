# Spec Delta

## MODIFIED Requirements

### Requirement: Webhook intake via smee-client
The agent SHALL support receiving GitHub webhook events in real time through
an smee-client listener configured from the `WEBHOOK_SMEE_URL` and
`WEBHOOK_SECRET` environment variables, read at startup. The listener SHALL
process only the event types the agent needs (issue and comment activity on
the configured repository) and SHALL ignore all other deliveries. When
either environment variable is missing or empty, the listener SHALL NOT
start and the agent SHALL operate on polling alone.

#### Scenario: Listener starts when configured
- **GIVEN** the environment provides `WEBHOOK_SMEE_URL` and
  `WEBHOOK_SECRET` and the `webhook` feature flag is on
- **WHEN** the agent starts
- **THEN** the smee-client listener connects and begins accepting deliveries

#### Scenario: Listener disabled when unconfigured
- **GIVEN** `WEBHOOK_SMEE_URL` or `WEBHOOK_SECRET` is not set or is empty
- **WHEN** the agent starts
- **THEN** no listener is started and the agent runs on the polling loop only

#### Scenario: Irrelevant events ignored
- **WHEN** the listener receives a delivery for an event type or repository
  outside the configured scope
- **THEN** the delivery is logged and dropped without triggering a cycle

### Requirement: Webhook signature validation
The agent SHALL validate the `X-Hub-Signature-256` header of every delivery
as an HMAC-SHA256 of the raw request body computed with the `WEBHOOK_SECRET`
environment variable value, using a timing-safe comparison. Deliveries that
are unsigned or whose signature does not match SHALL be rejected and logged,
and SHALL never trigger a manager cycle or any other agent action.

#### Scenario: Valid signature accepted
- **GIVEN** a delivery carries a correct `X-Hub-Signature-256` computed with
  the configured secret
- **WHEN** the listener processes it
- **THEN** the delivery passes signature validation and proceeds to actor
  authorization

#### Scenario: Invalid or missing signature rejected
- **WHEN** a delivery has no signature header or its signature does not match
  the configured secret
- **THEN** the agent rejects the delivery, logs the rejection, and takes no
  action on its contents
# Spec Delta

## ADDED Requirements

### Requirement: Webhook intake via smee-client
The agent SHALL support receiving GitHub webhook events in real time through
an smee-client listener configured with a `SMEE_URL` environment variable.
The listener SHALL process only the event types the agent needs (issue and
comment activity on the configured repository) and SHALL ignore all other
deliveries. When `SMEE_URL` or the webhook secret is not configured, the
listener SHALL NOT start and the agent SHALL operate on polling alone.

#### Scenario: Listener starts when configured
- **GIVEN** `SMEE_URL` and `WEBHOOK_SECRET` are set and the `webhook` feature
  flag is on
- **WHEN** the agent starts
- **THEN** the smee-client listener connects and begins accepting deliveries

#### Scenario: Listener disabled when unconfigured
- **GIVEN** `SMEE_URL` or `WEBHOOK_SECRET` is missing
- **WHEN** the agent starts
- **THEN** no listener is started and the agent runs on the polling loop only

#### Scenario: Irrelevant events ignored
- **WHEN** the listener receives a delivery for an event type or repository
  outside the configured scope
- **THEN** the delivery is logged and dropped without triggering a cycle

### Requirement: Webhook signature validation
The agent SHALL validate the `X-Hub-Signature-256` header of every delivery
as an HMAC-SHA256 of the raw request body computed with the configured
`WEBHOOK_SECRET`, using a timing-safe comparison. Deliveries that are unsigned
or whose signature does not match SHALL be rejected and logged, and SHALL
never trigger a manager cycle or any other agent action.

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

### Requirement: Webhook actor authorization
The agent SHALL only act on a signature-valid delivery when the delivery's
actor is listed in the configured maintainer list (`MAINTAINERS`).
Deliveries from actors outside the list SHALL be ignored, applying the same
authorization rule the polling path enforces.

#### Scenario: Maintainer actor accepted
- **GIVEN** the maintainer list includes "alice"
- **WHEN** a signature-valid delivery from "alice" arrives
- **THEN** the agent processes the event

#### Scenario: Non-maintainer actor ignored
- **GIVEN** the maintainer list includes "alice"
- **WHEN** a signature-valid delivery from "charlie" arrives
- **THEN** the agent ignores the event and takes no action

### Requirement: Webhook events trigger immediate cycles
The agent SHALL trigger an immediate evidence-gated poll cycle upon a
signature-valid, maintainer-authorized delivery instead of waiting for the
next scheduled poll. Bursts of deliveries SHALL be coalesced so that queued
events do not spawn concurrent manager cycles.

#### Scenario: Real-time wake-up
- **WHEN** a valid authorized delivery arrives between scheduled polls
- **THEN** the agent runs an evidence-gated poll cycle immediately

#### Scenario: Burst coalescing
- **GIVEN** multiple valid deliveries arrive in quick succession
- **WHEN** the first delivery triggers a cycle
- **THEN** subsequent deliveries are handled by that or the next cycle rather
  than starting concurrent manager cycles

### Requirement: Webhook failure degrades to polling
The agent SHALL keep running on the polling loop when the webhook listener
fails to connect or drops its connection, logging the failure and retrying;
webhook unavailability SHALL NOT stop the agent.

#### Scenario: Connection failure does not crash the agent
- **GIVEN** the smee endpoint is unreachable at startup
- **WHEN** the listener fails to connect
- **THEN** the agent logs the failure, continues polling on schedule, and
  retries the connection
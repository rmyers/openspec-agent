# webhook-intake Specification

## Purpose

Receives GitHub issue and issue-comment events in real time through a
smee-client webhook listener, validates delivery signatures, authorizes
actors against the maintainer list, and feeds accepted updates into durable
per-issue queues with guarded cancellation of in-flight actions, degrading
gracefully to polling when webhooks are unavailable.

## Requirements

### Requirement: Webhook intake via smee-client
The agent SHALL support receiving GitHub webhook events in real time through
an smee-client listener configured from the repo-root `openspec-agent.json` config
file (`webhook.smeeUrl`). The listener SHALL process only the event types the
agent needs (issue and comment activity on the configured repository) and
SHALL ignore all other deliveries. When the webhook section is absent or
incomplete in the config file, the listener SHALL NOT start and the agent
SHALL operate on polling alone.

#### Scenario: Listener starts when configured
- **GIVEN** the repo-root `openspec-agent.json` configures `webhook.smeeUrl` and
  `webhook.webhookSecret` and the `webhook` feature flag is on
- **WHEN** the agent starts
- **THEN** the smee-client listener connects and begins accepting deliveries

#### Scenario: Listener disabled when unconfigured
- **GIVEN** the config file has no `webhook` section or it is missing
  `smeeUrl` or `webhookSecret`
- **WHEN** the agent starts
- **THEN** no listener is started and the agent runs on the polling loop only

#### Scenario: Irrelevant events ignored
- **WHEN** the listener receives a delivery for an event type or repository
  outside the configured scope
- **THEN** the delivery is logged and dropped without triggering a cycle

### Requirement: Webhook signature validation
The agent SHALL validate the `X-Hub-Signature-256` header of every delivery
as an HMAC-SHA256 of the raw request body computed with the
`webhook.webhookSecret` value from the repo-root `openspec-agent.json` config file,
using a timing-safe comparison. Deliveries that are unsigned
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

### Requirement: Per-issue event queue
The agent SHALL persist signature-valid, maintainer-authorized deliveries into
a file-based pending queue in the agent store before processing them. Each
delivery is written as one file carrying a timestamp (for ordering) and a
message id (for idempotency). On startup the agent SHALL scan the pending
folder and handle every pending task in timestamp order. Deliveries whose
message id is already pending or processed SHALL be skipped, and items SHALL
be marked processed once their cycle completes.

#### Scenario: Pending deliveries survive an interruption
- **GIVEN** a valid delivery was persisted to the pending folder but the
  agent was interrupted before processing it
- **WHEN** the agent restarts
- **THEN** the startup scan finds the pending task and handles it

#### Scenario: Duplicate deliveries are idempotent
- **GIVEN** a delivery with a given message id is already pending or was
  already processed
- **WHEN** the same message id arrives again
- **THEN** the agent skips it without running another cycle

#### Scenario: Pending items are handled in timestamp order
- **GIVEN** multiple deliveries are pending in the pending folder
- **WHEN** the agent recovers them on startup
- **THEN** they are handled oldest first, by timestamp

### Requirement: Independent per-issue processing
Events for different issues SHALL be handled independently: one issue's queue
SHALL NOT block, delay, or cancel another issue's events, and the agent SHALL
NOT run concurrent manager cycles for the same issue.

#### Scenario: Events for different issues are independent
- **GIVEN** issue #41 and issue #42 each have queued events
- **WHEN** the agent processes issue #41's queue
- **THEN** issue #42's queued events remain pending and are processed on
  their own schedule, unaffected by issue #41's work

#### Scenario: One cycle per issue
- **GIVEN** multiple valid deliveries for the same issue arrive in quick
  succession
- **WHEN** the first delivery triggers a cycle for that issue
- **THEN** the remaining deliveries are handled by that or the next cycle for
  that issue rather than starting concurrent manager cycles

### Requirement: Cancel in-flight actions on newer updates
The agent SHALL cancel an in-flight poll or agent action for an issue when a
newer valid update arrives for that same issue, but ONLY when the in-flight
session's identifiers — issue number, branch, and current head sha — all
match the current state of the issue and branch. If any identifier does not
match (the branch moved on, the sha changed, or the session belongs to a
different issue), the in-flight action SHALL NOT be canceled and the new
update SHALL be queued for normal processing.

#### Scenario: Cancellation when all identifiers match
- **GIVEN** an agent action is in flight for issue #42 on branch `issue-42`
  at sha `abc123`
- **WHEN** a newer valid update arrives for issue #42 and the session's issue
  number, branch, and sha all still match the current state
- **THEN** the agent cancels the in-flight action and re-processes the issue
  from the new state

#### Scenario: No cancellation when identifiers diverge
- **GIVEN** an agent action is in flight for issue #42 recorded at sha
  `abc123`
- **WHEN** a newer valid update arrives for issue #42 but the branch head is
  now `def456`
- **THEN** the agent does not cancel the in-flight action and queues the new
  update for normal processing

#### Scenario: No cross-issue cancellation
- **GIVEN** an agent action is in flight for issue #41
- **WHEN** a newer valid update arrives for issue #42
- **THEN** the in-flight action for issue #41 is not canceled; issue #42's
  update is queued independently

### Requirement: Webhook events trigger immediate cycles
The agent SHALL trigger an immediate evidence-gated poll cycle upon a
signature-valid, maintainer-authorized delivery instead of waiting for the
next scheduled poll.

#### Scenario: Real-time wake-up
- **WHEN** a valid authorized delivery arrives between scheduled polls
- **THEN** the agent runs an evidence-gated poll cycle immediately

### Requirement: Webhook failure degrades to polling
The agent SHALL keep running on the polling loop when the webhook listener
fails to connect or drops its connection, logging the failure and retrying;
webhook unavailability SHALL NOT stop the agent.

#### Scenario: Connection failure does not crash the agent
- **GIVEN** the smee endpoint is unreachable at startup
- **WHEN** the listener fails to connect
- **THEN** the agent logs the failure, continues polling on schedule, and
  retries the connection

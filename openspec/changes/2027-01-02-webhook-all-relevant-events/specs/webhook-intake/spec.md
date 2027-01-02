# Spec Delta

## MODIFIED Requirements

### Requirement: Webhook intake via smee-client
The agent SHALL receive GitHub webhook events in real time via an
smee-client listener configured from the `WEBHOOK_SMEE_URL` and
`WEBHOOK_SECRET` environment variables. The listener SHALL process only
issue activity, issue comments, and pull-request events (`pull_request`,
`pull_request_review`, `pull_request_review_comment`) on the configured
repository, and SHALL ignore all other deliveries. When either variable is
missing or empty, the listener SHALL NOT start; the agent runs
polling-only.

#### Scenario: Listener starts when configured
- **GIVEN** the environment provides `WEBHOOK_SMEE_URL` and
  `WEBHOOK_SECRET` and the `webhook` feature flag is on
- **WHEN** the agent starts
- **THEN** the smee-client listener connects and begins accepting deliveries

#### Scenario: Listener disabled when unconfigured
- **GIVEN** `WEBHOOK_SMEE_URL` or `WEBHOOK_SECRET` is not set or is empty
- **WHEN** the agent starts
- **THEN** no listener is started and the agent runs on the polling loop only

#### Scenario: Pull-request events are in scope
- **WHEN** the listener receives a signature-valid delivery from a
  maintainer for a `pull_request`, `pull_request_review`, or
  `pull_request_review_comment` event on the configured repository
- **THEN** the delivery is accepted and enqueued for processing

#### Scenario: Irrelevant events ignored
- **WHEN** the listener receives a delivery for an event type or repository
  outside the configured scope
- **THEN** the delivery is logged and dropped without triggering a cycle

### Requirement: Webhook events trigger immediate cycles
The agent SHALL treat a signature-valid, maintainer-authorized delivery as a
wake-up signal that something changed on the issue or pull request: after a
short debounce pause, the agent SHALL run one evidence-gated poll cycle for
that issue instead of waiting for the next scheduled poll. The evidence
request drives the actual work, and the existing evidence gate decides
whether a manager cycle fires.

#### Scenario: Real-time wake-up
- **WHEN** a valid authorized delivery arrives between scheduled polls
- **THEN** the agent runs an evidence-gated poll cycle for that issue after
  the debounce pause, without waiting for the next interval

#### Scenario: Non-maintainer events ignored
- **GIVEN** the maintainer list includes "alice"
- **WHEN** a signature-valid delivery from "charlie" arrives for a tracked
  issue or pull request
- **THEN** the agent ignores the event and takes no action

## ADDED Requirements

### Requirement: Webhook deliveries carry the issue or pull request number
The agent SHALL extract the issue or pull request number a delivery concerns
from the delivery payload — `issue.number` for issue and issue-comment
events, `pull_request.number` for pull-request events (GitHub issues and
pull requests share one number space) — and SHALL key the per-issue queue by
that number. A delivery carrying neither number SHALL be ignored.

#### Scenario: Pull-request event keyed by PR number
- **WHEN** a `pull_request_review` delivery for pull request #42 arrives
- **THEN** the agent enqueues it against issue/PR number 42

#### Scenario: Delivery without a number ignored
- **WHEN** a signature-valid, maintainer-authorized delivery carries
  neither `issue.number` nor `pull_request.number`
- **THEN** the agent logs it and drops it without triggering a cycle

### Requirement: Webhook debouncing coalesces related events
The agent SHALL coalesce webhook deliveries for the same issue that arrive
within a short debounce window into a single evidence-gated poll cycle: each
accepted delivery SHALL reset that issue's debounce timer, and the cycle
SHALL run when the timer expires. A maximum-wait cap SHALL force the cycle
even if deliveries keep arriving. Deliveries for different issues SHALL
debounce independently.

#### Scenario: Review and review comment coalesce
- **GIVEN** a `pull_request_review` and a `pull_request_review_comment`
  delivery for the same pull request arrive within the debounce window
- **WHEN** the debounce timer expires
- **THEN** the agent runs one evidence-gated cycle for that issue, not one
  per delivery

#### Scenario: Max-wait cap forces a cycle
- **GIVEN** deliveries for one issue keep arriving faster than the debounce
  window
- **WHEN** the maximum-wait cap elapses since the first delivery of the
  burst
- **THEN** the agent runs an evidence-gated cycle for that issue

#### Scenario: Independent per-issue debouncing
- **GIVEN** issue #41 and issue #42 each have an accepted delivery pending
- **WHEN** the agent processes the debounce timers
- **THEN** each issue's cycle is scheduled independently and one issue's
  deliveries never delay or cancel another issue's

### Requirement: Cross-issue events wait for in-flight delegation
While a worker session is actively processing a delegated task for one
issue, the agent SHALL defer webhook-triggered processing for other issues:
the evidence-gated manager cycle for the affected issue SHALL wait until the
in-flight delegation finishes before starting. The deferred delivery SHALL
remain durably queued until its cycle runs, and the in-flight delegation
SHALL NOT be canceled or interleaved by the arriving event.

#### Scenario: Review on another issue waits for the delegation
- **GIVEN** issue 42 has an active worker session and the manager is
  mid-delegation to it
- **WHEN** a signature-valid maintainer review delivery for issue 43
  arrives
- **THEN** the delivery is accepted and durably queued, and issue 43's
  evidence-gated cycle does not start until issue 42's delegation finishes

#### Scenario: In-flight delegation is never interrupted
- **WHEN** an event for a different issue arrives while a worker delegation
  is in flight
- **THEN** the in-flight delegation and its worker session run to
  completion unaffected

#### Scenario: Deferred cycle runs after the delegation finishes
- **WHEN** issue 42's delegation finishes
- **THEN** issue 43's evidence-gated cycle runs and its delivery is marked
  processed
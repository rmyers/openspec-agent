# Proposal

Issue: #27. Branch: `issue-27`.

## Why

The webhook intake currently accepts only two event types — `issues` and
`issue_comment` (`RELEVANT_EVENTS` in `src/webhook.ts`). The agent's actual
work, however, revolves around pull requests: maintainer review feedback
arrives as `pull_request_review` and `pull_request_review_comment` events,
and PR state changes arrive as `pull_request` events. Those deliveries are
logged and dropped:

```
Webhook ignored-event: event "pull_request_review" is outside the configured scope
Webhook ignored-event: event "pull_request_review_comment" is outside the configured scope
```

The result is that webhook wake-ups miss the majority of the maintainer
activity the evidence gate cares about, and the agent falls back to waiting
for the hourly reconciliation poll. Additionally, related events fire
nearly simultaneously (a review and its inline review comments arrive as
separate deliveries at roughly the same time), so the current one-cycle-per-
delivery handling would run redundant evidence requests if the scope were
expanded naively.

## What Changes

- **Expand the accepted webhook events** from `["issues", "issue_comment"]`
  to also cover the PR-related events the agent depends on: `pull_request`,
  `pull_request_review`, and `pull_request_review_comment` (issue comments
  on PRs already arrive as `issue_comment`). The scope gate keeps the
  repository check, so only events on the configured repo are accepted.
- **Extract the issue/PR number from PR payloads**: PR events carry the
  number under `pull_request.number` (GitHub issues and PRs share one
  number space), so `extractIssueNumber` learns to read both shapes; the
  per-issue queue keying is unchanged.
- **Treat a webhook as a wake-up signal, not a work order**: an accepted
  delivery means "something changed on this issue/PR". The actual work is
  driven by running the evidence GraphQL request (the existing
  evidence-gated `pollOnce()` cycle), which already collects PR comments,
  reviews, review decisions, and CI status deterministically. The
  maintainer-only actor gate is unchanged: events from non-maintainer
  actors are ignored.
- **Debounce/coalesce related webhooks**: after an accepted delivery for an
  issue, the agent waits a short pause (a few seconds) before running the
  evidence request; each new accepted delivery for the same issue resets
  the pause. A burst of related events (e.g. `pull_request_review` +
  `pull_request_review_comment` firing together) coalesces into a single
  evidence-gated cycle per issue. A maximum-wait cap prevents a continuous
  event stream from starving the cycle indefinitely.
- **Defer cross-issue events during an in-flight delegation**: when a
  webhook arrives for one issue while a worker session for a different
  issue is actively processing a delegated task (issue 42's worker is
  mid-delegation and issue 43 receives a new review), the new delivery is
  accepted and durably queued, but its evidence-gated manager cycle waits
  until the in-flight delegation finishes before starting — the two never
  interleave. The in-flight delegation is never canceled or preempted by
  the arriving event.
- **Reuse the existing durable machinery**: accepted deliveries keep being
  persisted to the `FileWebhookQueue` pending folder (timestamped, message-
  id idempotent, recovered on startup), and the per-issue queue, guarded
  cancellation, and evidence-gate behavior stay exactly as they are — the
  debounce sits between "delivery accepted" and "run the cycle".

## Out of scope

- No changes to the evidence GraphQL query or the evidence gate: it already
  observes PR comments, reviews, review decisions, and CI status; the
  webhook change only makes the agent *notice* those events sooner.
- No changes to the signature validation, actor authorization, maintainer
  trust rules, or the polling posture (startup + hourly reconciliation).
- No changes to the delegation or cancellation semantics: an arriving
  event never cancels or preempts an in-flight delegation or worker
  session, and the existing same-issue cancellation guard (issue number,
  branch, and head sha must all match) is unchanged.
- No new GitHub App, no webhook replay/backfill, no changes to the proxy,
  dashboard, or manager/worker workflow.
- No new configuration surface: the debounce pause is a module constant
  with a sensible default (a few seconds), not a new env var or config key.

## Capabilities

### Modified Capabilities

- `webhook-intake`: the accepted event scope expands to the PR-related
  events; deliveries become debounced wake-up signals that coalesce into
  one evidence-gated cycle per issue; issue/PR number extraction covers PR
  payloads; events for other issues defer while a worker delegation is in
  flight.

## Impact

- `src/webhook.ts` — `RELEVANT_EVENTS` expansion, `extractIssueNumber`
  handles `pull_request.number`.
- `src/agent.ts` — webhook wiring gains the per-issue debounce timer
  between delivery acceptance and the evidence-gated cycle, plus a global
  delegation lock that webhook-triggered cycles wait on before starting;
  `FileWebhookQueue` persistence, idempotency, and startup recovery are
  unchanged.
- `src/manager.ts` — the `delegate_to_worker` tool holds the delegation
  lock for the worker's full run so only one worker delegation is in
  flight at a time.
- `src/test/` — tests for the expanded scope, PR number extraction,
  debounce coalescing (review + review_comment → one cycle), the max-wait
  cap, cross-issue deferral during an in-flight delegation, and unchanged
  actor-gate behavior.
- `docs/architecture.md`, `CHANGELOG.md`.

## Approval

- status: pending
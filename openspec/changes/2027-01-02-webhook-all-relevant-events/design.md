# Design

Design decisions for the webhook-all-relevant-events change (issue #27).

## 1. Expanded event scope

`RELEVANT_EVENTS` in `src/webhook.ts` expands from:

```ts
["issues", "issue_comment"]
```

to:

```ts
["issues", "issue_comment", "pull_request", "pull_request_review", "pull_request_review_comment"]
```

Rationale per event:

- `pull_request` — PR opened/edited/closed/merged/reopened: state changes
  the evidence gate already tracks (state, merged flag, draft flag).
- `pull_request_review` — a maintainer submitted a review
  (`APPROVED` / `CHANGES_REQUESTED` / `COMMENTED`): the review decision is
  gate-relevant input.
- `pull_request_review_comment` — inline review comments on the PR diff:
  revision feedback the manager must see.
- `issue_comment` (already accepted) — GitHub delivers comments on PRs as
  `issue_comment` events too (the payload's `issue` field points at the
  PR), so PR conversation comments are already covered; no change needed
  for that path.

The scope gate's repository check (`repository.full_name === owner/repo`)
applies unchanged to every event type, so deliveries for other repositories
stay ignored. The signature and actor gates are untouched: every delivery
still passes HMAC validation and the maintainer-list check before anything
happens. Events from non-maintainer actors (including the agent's own
account and bots) are ignored exactly as today.

## 2. Issue/PR number extraction

GitHub issues and pull requests share one number space, so the per-issue
queue keying works for both — but the payload shapes differ:

- `issues`, `issue_comment`: number under `issue.number`.
- `pull_request`, `pull_request_review`, `pull_request_review_comment`:
  number under `pull_request.number`.

`extractIssueNumber` is extended to read `issue.number` first and fall back
to `pull_request.number`. A delivery carrying neither is ignored (existing
behavior: "delivery carries no issue number"). No other queue machinery
changes: `WebhookDelivery.issueNumber` remains the single key, and events
for different issues/PRs stay independent.

## 3. Webhook as wake-up signal + debounce

The core posture change: **an accepted delivery is a signal that something
changed on an issue/PR, not the work itself.** The work is the evidence
GraphQL request — `pollOnce()` already collects PR comments, reviews,
review decisions, CI status, and shas deterministically, and the evidence
gate decides whether a manager cycle fires. The webhook's only job is to
make the agent run that request sooner than the hourly reconciliation.

Because related events fire nearly simultaneously (a review and its inline
review comments arrive as separate deliveries within the same second),
running one cycle per delivery would issue redundant GraphQL requests and
redundant evidence diffs. Instead, deliveries are **debounced per issue**:

1. A delivery passes the gates and is persisted to the existing
   `FileWebhookQueue` pending folder (unchanged: timestamped file, message-
   id idempotency, startup recovery).
2. The cancellation guard is evaluated against any in-flight action for the
   issue (unchanged).
3. Instead of scheduling an immediate cycle, the agent **resets a per-issue
   debounce timer** (default 5 seconds). Each new accepted delivery for the
   same issue pushes the timer out.
4. When the timer expires, the agent runs **one** evidence-gated cycle
   (`pollOnce()`) for that issue and marks every pending item for that
   issue processed in the durable queue.
5. A **max-wait cap** (default 30 seconds from the first delivery of a
   burst) forces the cycle even if deliveries keep arriving, so a
   continuous event stream can never starve the cycle indefinitely.

The debounce lives in `src/agent.ts` (or a small helper alongside
`webhook-queue.ts`) as a per-issue timer map; it replaces the current
"drain the queue immediately, one cycle per delivery" scheduling in
`scheduleWebhookDelivery`. The per-issue serial guarantee (never concurrent
cycles for one issue) is preserved: the debounced cycle runs through the
same `IssueEventQueue.processNext` path, and a delivery arriving while a
cycle is in flight simply queues for the next one.

Both constants are module-level defaults, not configuration: the issue asks
for "a pause a few seconds or so", and adding config surface is out of
scope.

## 4. Cross-issue serialization around worker delegation

Per-issue queues are independent by design: one issue's webhook work never
blocks or cancels another's. That independence is correct for queueing, but
it is not sufficient once the manager delegates to worker sessions. A
worker session runs in the repository working tree with full tooling (git,
gh, openspec), and the manager's `delegate_to_worker` tool waits for the
worker's result before the manager continues. If issue 42's worker is
mid-delegation and a webhook for issue 43 fires a cycle, a naive per-issue
drain would start issue 43's manager cycle — and potentially issue 43's
worker — while issue 42's worker is still running. Two workers interleaving
git operations on the same checkout is exactly the failure the maintainer
flagged in the issue #27 review: "issue 42 has active worker session, issue
43 has a new review on it. That should wait for the manager to finish its
delegation to the worker instance."

The fix is a **global delegation lock**, a single agent-level mutex that
represents "a worker delegation is in flight":

1. The `delegate_to_worker` tool holds the lock for the worker's full run
   (session creation → prompt → compaction → dispose). Only one worker
   delegation executes at a time across all issues, regardless of what
   triggered the cycle — this also protects the hourly reconciliation path.
   It extends the manager-loop guarantee ("SHALL NOT issue parallel or
   interleaved delegations") from within a single cycle to across
   concurrently-triggered cycles.
2. A webhook-triggered evidence-gated cycle waits for the lock before it
   starts. If a delegation is in flight, the cycle does not begin until the
   delegation finishes; the delivery stays in the durable pending queue and
   is marked processed only after the cycle actually runs (existing
   `markProcessed` timing).
3. The in-flight delegation is never canceled, preempted, or interleaved by
   an arriving event. The existing cancellation guard is unchanged: it only
   cancels when issue number, branch, and head sha all match, so a
   cross-issue event never cancels anything.

Interaction with the debounce (section 3): the per-issue debounce timer may
expire while the lock is held; the cycle's start is simply deferred until
the lock is released. Waiting cycles proceed once the delegation finishes,
and per-issue queues still serialize cycles for the same issue. The lock
adds a cross-issue constraint only around delegation — it does not change
per-issue queueing, debounce/coalescing, or the evidence gate.

## 5. What does not change

- **Signature validation** — HMAC-SHA256, timing-safe, reject-and-log.
- **Actor authorization** — maintainer-only; non-maintainer events ignored.
- **Durable queue** — `FileWebhookQueue` pending folder, idempotency,
  startup recovery, timestamp ordering.
- **Cancellation guard** — cancel only when issue number, branch, and head
  sha all match.
- **Evidence gate** — the GraphQL evidence query and the gate logic are
  untouched; PR comments/reviews were already visible to the gate, the
  change only makes the agent notice the events that carry them.
- **Polling posture** — startup poll + hourly reconciliation unchanged.

## 6. Testing

- Scope: each new event type accepted on the configured repo; other repos
  and other event types still ignored.
- Extraction: `issue.number` and `pull_request.number` payloads resolve to
  the same issue number; neither present → ignored.
- Debounce: two deliveries for one issue within the pause → one cycle;
  deliveries for different issues → independent timers; max-wait cap forces
  a cycle under a continuous stream.
- Delegation serialization: issue 42 mid-delegation + issue 43 review →
  issue 43's cycle is deferred until the delegation finishes, then runs;
  the in-flight delegation is never interrupted.
- Regression: actor gate, signature gate, idempotency, and startup recovery
  tests keep passing unchanged.
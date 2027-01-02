# Design

Design decisions for the webhook-support-with-smee change, including
revisions from maintainer review on PR #22.

## 1. Webhook intake and delivery handling

`smee-client` connects outbound to a smee tunnel (`webhook.smeeUrl`), so the
agent needs no inbound port — consistent with the proxy-mediated,
credential-isolated deployment. Deliveries flow through three deterministic
gates before any agent action:

1. **Signature gate** — `X-Hub-Signature-256` HMAC-SHA256 over the raw body,
   verified with `webhook.webhookSecret` using a timing-safe comparison.
   Unsigned or mismatched deliveries are logged and dropped.
2. **Actor gate** — the delivery actor must be in `MAINTAINERS`, the same
   authorization rule the polling path enforces.
3. **Scope gate** — only configured event types (issue/comment activity) on
   the configured repository are accepted.

Surviving deliveries are persisted into a **file-based pending queue in the
agent store** before they are processed: each delivery is written to a pending
folder (`<sessionsDir>/webhook-pending/`) as one JSON file carrying a
timestamp (for ordering) and a message id (the `X-GitHub-Delivery` GUID, or a
content-hash fallback for idempotency). On startup the main loop scans the
pending folder and handles every pending task oldest first; items are marked
processed once their cycle completes, and a delivery whose message id is
already pending or processed is skipped — so an interruption never loses an
update and never re-processes one.

On top of the durable folder, deliveries are scheduled through a **per-issue
queue** keyed by issue number. Queues are independent: events for issue A
never block, delay, or cancel events for issue B, and the agent never runs
concurrent manager cycles for the same issue.

### Cancellation of in-flight actions

When a newer valid update arrives for an issue that already has an in-flight
poll or agent action, the agent MAY cancel the in-flight action and re-process
from the new state — but ONLY when the in-flight session's identifiers all
match current state:

- the session's **issue number** equals the update's issue,
- the session's **branch** (`issue-<number>`) still exists and is checked out
  for that issue, and
- the session's recorded **head sha** equals the branch's current head sha.

If any identifier diverges (branch moved, sha changed, session belongs to a
different issue), cancellation is refused and the update is queued normally.
This guard prevents cancelling work whose preconditions no longer hold — a
stale sha means the in-flight action may have already pushed state the new
cycle must account for, not discard.

Cancellation is cooperative: the agent requests cancellation, the in-flight
cycle stops at its next safe point (between tasks, never mid-commit), and the
queued update drives the next cycle.

## 2. Configuration: repo-root `openspec-agent.json` (revisions)

Maintainer feedback (PR #22 review): flags should be a config file set in the
repo root so end users can set values properly, rather than environment
variables; and the file should be named `openspec-agent.json` rather than
`flags.json`.

Design: the existing `flags.json` control surface is **renamed and moved from
the sessions directory to the repository root as `openspec-agent.json`**,
extended with a `webhook` section:

```json
{
  "features": { "webhook": true },
  "pollIntervalMs": 3600000,
  "webhook": {
    "smeeUrl": "https://smee.io/your-channel",
    "webhookSecret": "..."
  }
}
```

- One file, one control surface: feature flags, poll frequency, and webhook
  intake settings all live in the repo root as `openspec-agent.json`,
  versionable and editable by end users without touching container env.
- No new environment variables are introduced. `SMEE_URL`/`WEBHOOK_SECRET`
  env vars from the first proposal draft are dropped. `POLL_INTERVAL` remains
  only as the fallback default when `pollIntervalMs` is absent (default
  posture: hourly).
- Fail-safe parsing is unchanged: missing or malformed file falls back to
  defaults (all features on, configured poll interval, no listener) with a
  warning.
- The JSON schema is renamed from `flags.schema.json` to
  `openspec-agent.schema.json` at the repo root and extended with the
  `webhook` section so editors can validate the file.

### Secret handling

`webhook.webhookSecret` in a repo-root file is sensitive. Deployments that
must not commit the secret SHOULD provide the file via a mounted/overridden
copy at deploy time (the file is read from the working tree each cycle) and
keep it out of version control; documentation will state this explicitly.

### Migration and consumers

- The agent reads `openspec-agent.json` from the repo root each cycle (same
  re-read semantics as today, so toggles apply without restart).
- The status dashboard currently reads `flags.json` from the sessions
  directory; it must be updated to read the repo-root `openspec-agent.json`
  (read-only).
- The sessions-directory `flags.json` is no longer written or read; the old
  file is ignored if present. The existing content keys (`features`,
  `pollIntervalMs`) carry over unchanged.

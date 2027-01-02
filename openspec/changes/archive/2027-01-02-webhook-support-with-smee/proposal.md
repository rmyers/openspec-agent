# Proposal

Issue: #21. Branch: `issue-21`. Revised per maintainer review on PR #22.

## Why

The agent discovers work by polling GitHub's GraphQL endpoint on a fixed
interval (default 60s). That works, but it generates a ton of traffic and log
noise, and updates are only as fresh as the interval. GitHub can instead push
webhook events; `smee-client` lets the agent receive them over an outbound
HTTP tunnel without exposing an inbound port. Events can be tailored to
exactly what the agent cares about, and they arrive in real time.

## What Changes

- **Webhook intake via smee-client**: an optional listener subscribes to a
  configured smee URL and processes only the event types the agent needs
  (issue/comment activity on the configured repo).
- **Signature validation**: every delivery is verified against its
  `X-Hub-Signature-256` HMAC using the configured webhook secret; unsigned or
  mismatched deliveries are rejected and logged, never processed.
- **Actor authorization**: a validated delivery is only acted on when its
  actor is in the configured `MAINTAINERS` list — the same rule the polling
  path enforces.
- **Durable per-issue queues and safe cancellation** (review revision):
  deliveries are persisted to a file-based pending folder (timestamped for
  ordering, message-id idempotent, recovered on startup) and queue per issue
  so events for different issues are handled independently; a newer update
  for an issue cancels an in-flight action for it only when the session's
  issue number, branch, and head sha all match current state.
- **Real-time wake-ups**: a valid, authorized delivery triggers an immediate
  evidence-gated poll/manager cycle instead of waiting for the next timer.
- **Reduced polling**: the GraphQL poll loop drops from every 60s to a poll at
  startup plus a configurable hourly reconciliation, so polling becomes a
  safety net rather than the primary signal. Webhook failures degrade back to
  polling.
- **Repo-root config file** (review revision): webhook settings and feature
  flags move from environment variables to `openspec-agent.json` at the repository
  root (extended with a `webhook` section), so end users can set these values
  by editing the repo. No new environment variables.
- **Documentation**: `docs/` and `openspec-agent.schema.json` updated for
  the config file, the `webhook` feature flag, and the new polling posture.

## Out of scope

- No inbound port opening, TLS termination, or self-hosted webhook relay —
  smee (or an equivalent tunnel) remains the transport.
- No changes to the manager/worker workflow, evidence-gating semantics, the
  proxy, or the dashboard contract; webhook events feed the existing
  evidence-gated cycle, they do not bypass it.
- No GitHub App migration or webhook-event replay/backfill.

## Capabilities

### New Capabilities

- `webhook-intake`: smee-client listener with signature validation,
  maintainer-actor authorization, event filtering, durable file-based
  per-issue queues, guarded cancellation, and real-time wake-ups.

### Modified Capabilities

- `issue-polling`: polling reduces to startup plus a configurable hourly
  reconciliation; webhook events trigger immediate polls.
- `polling-flags`: the control surface becomes `openspec-agent.json` at the
  repo root (renamed from `flags.json`) and gains a `webhook` settings
  section plus a `webhook` feature flag.
- `deployment`: no new environment variables; settings come from the
  repo-root config file; `POLL_INTERVAL` default posture becomes hourly.

## Impact

- `src/` — new `webhook.ts` listener (gates) and `webhook-queue.ts` (durable
  pending folder, per-issue queues, cancellation), `flags.ts` (repo-root
  location, webhook section), `agent.ts` loop wiring.
- `dashboard/server.js` — read `openspec-agent.json` from the repo root.
- `package.json` — `smee-client` dependency; `openspec-agent.schema.json`
  extension.
- `src/test/` — tests for the gates, queue isolation, cancellation guards,
  and config parsing.
- `docs/` — architecture, usage, getting-started, flags docs; `CHANGELOG.md`.

## Approval

- status: accepted
- accepted-by: rmyers
- date: 2027-01-02

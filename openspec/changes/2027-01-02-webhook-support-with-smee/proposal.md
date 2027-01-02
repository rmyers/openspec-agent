# Proposal

Issue: #21. Branch: `issue-21`.

## Why

The agent discovers work by polling GitHub's GraphQL endpoint on a fixed
interval (default 60s). That works, but it generates a ton of traffic and log
noise, and updates are only as fresh as the interval. GitHub can instead push
webhook events; `smee-client` lets the agent receive them over an outbound
HTTP tunnel without exposing an inbound port — a good fit for the
proxy-mediated, credential-isolated deployment. Webhook events can be tailored
to exactly what the agent cares about, and they arrive in real time.

## What Changes

- **Webhook intake via smee-client**: the agent gains an optional webhook
  listener built on `smee-client`. It subscribes to a configurable smee URL
  and processes only the event types the agent needs (issue and comment
  activity on the configured repo).
- **Signature validation**: every delivery is verified against the
  `X-Hub-Signature-256` HMAC using a configured webhook secret; unsigned or
  mismatched deliveries are rejected and logged, never processed.
- **Actor authorization**: a validated delivery is only acted on when its
  actor is listed in the configured `MAINTAINERS` array — the same
  authorization rule the polling path already enforces.
- **Real-time wake-ups**: a valid, authorized delivery triggers an immediate
  evidence-gated poll/manager cycle instead of waiting for the next timer.
- **Reduced polling**: the GraphQL poll loop drops from every 60s to a poll at
  startup plus a configurable hourly reconciliation (e.g.
  `POLL_INTERVAL=3600000`), so polling becomes a safety net rather than the
  primary signal. Webhook failures degrade gracefully back to polling.
- **Documentation**: `docs/architecture.md`, `docs/usage.md`,
  `docs/getting-started.md`, and `flags.schema.json`/`docs/flags.md` updated
  for the new env vars (`SMEE_URL`, `WEBHOOK_SECRET`), the `webhook` feature
  flag, and the new default polling posture.

## Out of scope

- No inbound port opening, TLS termination, or self-hosted webhook relay —
  smee (or an equivalent tunnel) remains the transport.
- No changes to the manager/worker workflow, evidence-gating semantics, the
  proxy, or the dashboard; webhook events feed the existing evidence-gated
  cycle, they do not bypass it.
- No GitHub App migration or webhook-event replay/backfill.

## Capabilities

### New Capabilities

- `webhook-intake`: smee-client based webhook listener with signature
  validation, maintainer-actor authorization, event filtering, and real-time
  wake-ups into the evidence-gated poll cycle.

### Modified Capabilities

- `issue-polling`: polling reduces to startup plus a configurable hourly
  reconciliation interval; webhook events trigger immediate polls.
- `polling-flags`: new `webhook` feature flag in `flags.json` to disable the
  listener at runtime without a restart.
- `deployment`: new `SMEE_URL` and `WEBHOOK_SECRET` environment variables;
  `POLL_INTERVAL` default posture changes to hourly.

## Impact

- `src/` — new webhook listener module (smee-client), config-loader env vars,
  agent loop wiring (wake-ups, reduced interval), flags schema.
- `package.json` — `smee-client` dependency.
- `docker-compose.yml` — `SMEE_URL` / `WEBHOOK_SECRET` passthrough.
- `src/test/` — unit tests for signature validation, actor filtering, event
  filtering, and flag handling.
- `docs/` — architecture, usage, getting-started, flags docs; `CHANGELOG.md`.

## Approval

- status: pending
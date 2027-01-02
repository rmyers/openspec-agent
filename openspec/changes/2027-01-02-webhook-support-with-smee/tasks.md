# Tasks

## 1. Configuration and dependency

- [ ] 1.1 Add `smee-client` as a dependency; add `SMEE_URL` and
  `WEBHOOK_SECRET` to `AgentConfig` and `src/config-loader.ts` (both optional;
  webhook listener disabled when either is missing, with a startup log line);
  change the `POLL_INTERVAL` default to 3600000 (hourly); pass both vars
  through the agent service in `docker-compose.yml`; add unit tests for config
  parsing

## 2. Webhook intake module

- [ ] 2.1 Implement `src/webhook.ts`: an smee-client listener that connects to
  `SMEE_URL`, validates every delivery's `X-Hub-Signature-256` HMAC-SHA256
  against `WEBHOOK_SECRET` (timing-safe comparison; reject and log unsigned or
  mismatched deliveries), filters to the configured issue/comment event types,
  and checks that the delivery actor is in the `MAINTAINERS` list before
  invoking a callback; cover signature accept/reject, actor allow/deny, and
  event filtering with node:test unit tests

## 3. Agent loop wiring

- [ ] 3.1 Wire the listener into `src/agent.ts`: start it when configured and
  the `webhook` feature flag is on; a valid authorized delivery triggers an
  immediate evidence-gated `pollOnce()` (deduplicating bursts so one cycle
  handles queued events); stop it cleanly on shutdown; log connection
  failures and degrade to the (now hourly) polling loop without crashing

## 4. Flags support

- [ ] 4.1 Add a `webhook` feature flag to `src/flags.ts` and
  `flags.schema.json` (default on; when off, the listener does not start and
  deliveries are ignored); add unit tests for flag parsing and fallback

## 5. Documentation

- [ ] 5.1 Update `docs/architecture.md` (webhook intake section, revised
  polling posture), `docs/usage.md` and `docs/getting-started.md` (new env
  vars, smee setup), and `docs/flags.md` (webhook flag); update
  `CHANGELOG.md`

## 6. Verification

- [ ] 6.1 Run `npm run build && npm run lint && npm run typecheck && npm test`
  and `openspec validate webhook-support-with-smee --strict`; verify all pass

## Workflow follow-up

- Archive the change after the project's review requirements are satisfied.
- Verify the archived result.
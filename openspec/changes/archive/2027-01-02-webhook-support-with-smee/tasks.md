# Tasks

## 1. Config file and dependency

- [x] 1.1 Add `smee-client` as a dependency; rename/move the flags control
  surface from the sessions-directory `flags.json` to repo-root
  `openspec-agent.json` (`src/flags.ts`); extend `parseFlags`/`loadFlags` and
  the schema (`openspec-agent.schema.json`, renamed from `flags.schema.json`)
  with a `webhook` section
  (`smeeUrl`, `webhookSecret`, both optional); change the `POLL_INTERVAL`
  default to 3600000 (hourly); add unit tests for parsing, the webhook
  section, and missing/malformed fallback

## 2. Webhook intake module

- [x] 2.1 Implement `src/webhook.ts`: an smee-client listener that connects to
  `webhook.smeeUrl`, validates every delivery's `X-Hub-Signature-256`
  HMAC-SHA256 against `webhook.webhookSecret` (timing-safe comparison; reject
  and log unsigned or mismatched deliveries), filters to the configured
  issue/comment event types, and checks that the delivery actor is in the
  `MAINTAINERS` list; cover signature accept/reject, actor allow/deny, and
  event filtering with node:test unit tests

## 3. Per-issue queues and cancellation

- [x] 3.1 Implement per-issue delivery queues keyed by issue number so events
  for different issues are handled independently and never run concurrent
  manager cycles for the same issue; implement the cancellation guard: a newer
  update for an issue cancels an in-flight action for it only when the
  session's issue number, branch, and head sha all match current state,
  otherwise queue normally; cover queue isolation and cancellation-match /
  cancellation-refused cases with unit tests

## 4. Agent loop wiring

- [x] 4.1 Wire the listener into `src/agent.ts`: start it when configured and
  the `webhook` feature flag is on; a valid authorized delivery triggers an
  immediate evidence-gated `pollOnce()` via the issue's queue; stop it cleanly
  on shutdown; log connection failures and degrade to the (now hourly)
  polling loop without crashing

## 5. Flags support

- [x] 5.1 Add a `webhook` feature flag to `src/flags.ts` and
  `openspec-agent.schema.json` (default on; when off, the listener does not
  start and deliveries are ignored); update the status dashboard
  (`dashboard/server.js`) to read `openspec-agent.json` from the repo root;
  add unit tests for flag parsing and fallback

## 6. Documentation

- [x] 6.1 Update `docs/architecture.md` (webhook intake, queues, cancellation,
  revised polling posture), `docs/usage.md` and `docs/getting-started.md`
  (repo-root `openspec-agent.json`, smee setup, secret handling), and `docs/flags.md`
  (webhook section and flag); update `CHANGELOG.md`

## 7. Verification

- [x] 7.1 Run `npm run build && npm run lint && npm run typecheck && npm test`
  and `openspec validate 2027-01-02-webhook-support-with-smee --strict`;
  verify all pass

## 8. Review revisions — second round

- [x] 8.1 Make the webhook queue file-based and durable (review comment
  5120463509): after a delivery passes the gates, persist it into a pending
  folder in the store (`<sessionsDir>/webhook-pending/`) as one file per
  message, carrying a timestamp (for sorting) and a message id (for
  idempotency); on startup the main loop scans the pending folder and handles
  every pending task in timestamp order; a delivery whose message id is
  already pending or already processed is skipped; items are marked processed
  once their cycle completes. Update the `webhook-intake` spec delta and
  `design.md`; add tests covering persistence across restart, startup
  recovery, timestamp ordering, and message-id idempotency
- [x] 8.2 Fix missing trailing newlines across the branch diff (review comment
  5120473326) and verify the full suite runs clean before pushing:
  `npm run build`, `npm run lint`, `npm run typecheck`, `npm test`, dashboard
  tests, and `openspec validate --all --strict`

## Workflow follow-up

- Archive the change after the project's review requirements are satisfied.
- Verify the archived result.

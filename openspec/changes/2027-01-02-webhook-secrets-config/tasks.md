# Tasks

## 1. Config file sheds the webhook section

- [x] 1.1 Remove `WebhookConfig` and the `webhook` section from
  `src/flags.ts`: `parseFlags` ignores a leftover `webhook` key with a
  warning naming `WEBHOOK_SMEE_URL` / `WEBHOOK_SECRET`; drop the section
  from `openspec-agent.schema.json`; update `src/test/flags.test.ts` for
  the new parsing and the migration warning

## 2. Webhook configuration from the environment

- [x] 2.1 Read `WEBHOOK_SMEE_URL` and `WEBHOOK_SECRET` at startup
  (`src/config.ts`), replace `isWebhookConfigured` with an
  environment-based check, and wire the values into the listener in
  `src/agent.ts` (start/stop still keyed off the per-cycle `webhook`
  feature flag); update `src/test/webhook.test.ts` and any affected agent
  tests for env-based configuration

## 3. Deployment and documentation

- [x] 3.1 Pass `WEBHOOK_SMEE_URL` / `WEBHOOK_SECRET` through
  `docker-compose.yml` (empty default = disabled); update `docs/flags.md`,
  `docs/architecture.md`, and `README.md` to describe env-based webhook
  configuration and drop the mounted-file workaround; record the change in
  `CHANGELOG.md`

## 4. Environment example file

- [ ] 4.1 Add `WEBHOOK_SMEE_URL` and `WEBHOOK_SECRET` to `.env.example` at
  the repo root, with comments explaining their purpose and that
  `WEBHOOK_SECRET` is sensitive and must not be committed
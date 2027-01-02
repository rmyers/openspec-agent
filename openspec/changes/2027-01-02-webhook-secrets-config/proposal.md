# Proposal

Issue: #25 ("chore: fix webhook secrets configuration"). Branch: `issue-25`.

## Why

The webhook-support-with-smee change (archived
`2027-01-02-webhook-support-with-smee`) put the webhook intake settings —
`webhook.smeeUrl` and `webhook.webhookSecret` — in the repo-root
`openspec-agent.json` config file. `webhookSecret` is a credential: every
other secret in this project (`GH_TOKEN`, `DASHBOARD_PASSWORD`, the signing
key, GitHub credentials for the proxy) is delivered through the environment,
never through a file in the repository tree. The config-file placement also
contradicts its own documentation, which tells operators to keep the secret
out of version control by mounting an overridden copy of the file at deploy
time — an awkward workaround that env vars solve natively.

## What Changes

- **Webhook settings move to environment variables**: the smee listener is
  configured from `WEBHOOK_SMEE_URL` (the smee tunnel URL) and
  `WEBHOOK_SECRET` (the shared secret for `X-Hub-Signature-256` validation),
  read at startup like every other configuration value. When either is
  missing or empty, no listener starts and the agent runs on polling alone —
  the same degradation as today.
- **`openspec-agent.json` sheds its `webhook` section**: the config file and
  `openspec-agent.schema.json` keep only feature flags and the poll frequency
  override. A `webhook` key left over from the old layout is ignored with a
  warning pointing at the new environment variables, so the migration is
  self-explanatory at runtime.
- **The `webhook` feature flag stays in the config file**: it remains a
  runtime toggle re-read each cycle (default on), so operators can stop the
  listener without a restart; the connection values themselves come from the
  environment.
- **Deployment and docs updated**: `docker-compose.yml` passes the two new
  variables through to the agent container; `.env.example` documents
  `WEBHOOK_SMEE_URL` and `WEBHOOK_SECRET` alongside the other deployment
  variables; `docs/flags.md`, `docs/architecture.md`, and the README describe
  the env-var configuration and drop the mounted-file workaround;
  `CHANGELOG.md` records the change.

## Out of scope

- **Removing the config file entirely.** The issue also asks why `flags`
  exists at all if it "should only be to turn on experiments", suggesting
  those could be env vars too. That is a broader design question — the
  config file gives versionable, restart-free toggles that env vars cannot —
  and is deliberately left for maintainer discussion rather than folded into
  this fix. This change only removes the webhook section, which was the
  piece that did not belong there.
- No changes to the listener's gates (signature validation, actor
  authorization, scope filtering), the per-issue queues, cancellation, or the
  evidence-gated cycle semantics; only where the values come from changes.
- No change to `POLL_INTERVAL`, feature-flag semantics, or the dashboard's
  read-only view of `openspec-agent.json`.

## Capabilities

### Modified Capabilities

- `polling-flags`: `openspec-agent.json` is the control surface for feature
  flags and poll frequency only; the `webhook` settings section is removed
  (leftover keys ignored with a migration warning). The `webhook` feature
  flag requirement is unchanged.
- `webhook-intake`: the listener is configured from the `WEBHOOK_SMEE_URL`
  and `WEBHOOK_SECRET` environment variables instead of the config file;
  absent or incomplete configuration still means polling-only.
- `deployment`: webhook intake becomes environment-configurable
  (`WEBHOOK_SMEE_URL`, `WEBHOOK_SECRET`), consistent with all other
  credentials; the secret is provided via the deployment environment and
  never committed.

## Impact

- `src/flags.ts` — drop `WebhookConfig` parsing; warn and ignore a leftover
  `webhook` key; `isWebhookConfigured` consults the environment instead.
- `src/config.ts` / `src/agent.ts` — read the two env vars at startup and
  pass them to the listener; listener start/stop still keyed off the
  per-cycle `webhook` feature flag.
- `openspec-agent.schema.json` — remove the `webhook` section.
- `src/test/` — update flags and webhook configuration tests.
- `docker-compose.yml` — pass `WEBHOOK_SMEE_URL` / `WEBHOOK_SECRET` to the
  agent container.
- `.env.example` — add the two new variables with comments explaining that
  `WEBHOOK_SECRET` is sensitive and must not be committed.
- `docs/flags.md`, `docs/architecture.md`, `README.md`, `CHANGELOG.md`.

## Approval

- status: accepted
- accepted-by: rmyers
- date: 2027-01-02
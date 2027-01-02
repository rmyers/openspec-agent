# Design

Design decisions for moving webhook configuration out of
`openspec-agent.json` and into the environment.

## 1. Why environment variables

`webhookSecret` is a credential. Every credential in this project already
flows through the environment: `GH_TOKEN` (proxy-injected),
`DASHBOARD_PASSWORD`, the SSH signing key (mounted socket), and the proxy's
GitHub credentials. The config-file placement forced a documented workaround
— "provide the file via a mounted/overridden copy at deploy time and keep it
out of version control" — that env vars make unnecessary. Moving both webhook
values to the environment also removes the temptation to commit a real
secret, since the file is otherwise edited and committed like normal repo
content.

## 2. Environment variable names and semantics

- `WEBHOOK_SMEE_URL` — the smee tunnel URL the listener connects to
  (e.g. `https://smee.io/your-channel`). Not a secret, but it belongs with
  the rest of the listener configuration.
- `WEBHOOK_SECRET` — the shared secret used to validate the
  `X-Hub-Signature-256` header of every delivery. Sensitive: supplied via
  the deployment environment (compose `.env` / orchestrator secrets), never
  committed.

Both names were the ones drafted in the original webhook proposal before
maintainer review moved everything to the config file; this change restores
them.

Read semantics: both variables are read once at startup, like
`GITHUB_OWNER`, `MAINTAINERS`, and `POLL_INTERVAL`. The listener is built
from these values when the agent starts; a missing or empty value means no
listener and polling-only operation — identical to today's "absent or
incomplete webhook section" behavior.

## 3. What stays in `openspec-agent.json`

The `webhook` **feature flag** stays in the config file. It is a runtime
toggle re-read each cycle (default on), which lets an operator silence the
listener without a container restart — something an env var cannot do. The
config file's remaining purpose (feature toggles + `pollIntervalMs`
override) is unchanged.

Migration: `parseFlags` stops accepting a `webhook` section. If one is
present, the parser logs a warning — "webhook settings moved to the
WEBHOOK_SMEE_URL / WEBHOOK_SECRET environment variables" — and ignores the
section, so an old file degrades to polling-only with a clear message instead
of failing. The JSON schema (`openspec-agent.schema.json`) drops the section
so editors flag it as unknown.

## 4. The broader "should flags be env too?" question

The issue questions whether the config file should exist at all beyond
experiment toggles. This proposal deliberately does not answer that: the
file provides versionable, restart-free configuration that env vars cannot,
and the answer belongs in a maintainer discussion, not bundled into a secret
hygiene fix. Out of scope, stated explicitly in the proposal.

## 5. Deployment

`docker-compose.yml` passes `WEBHOOK_SMEE_URL=${WEBHOOK_SMEE_URL:-}` and
`WEBHOOK_SECRET=${WEBHOOK_SECRET:-}` to the agent container (empty default =
disabled, matching the polling-only degradation). `.env.example` gains both
variables with comments — flagging `WEBHOOK_SECRET` as sensitive and never
to be committed — so the documented setup path stays complete. No dashboard
change: the dashboard reads `openspec-agent.json` read-only and never
touched the webhook values.
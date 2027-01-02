# openspec-agent.json: feature flag and poll frequency control surface

`openspec-agent.json` is the control surface for the agent's feature
enable/disable toggles and an optional poll frequency override. It lets
operators configure the agent by editing one file in the repository. Webhook
intake settings are not carried here: they come from the `WEBHOOK_SMEE_URL`
and `WEBHOOK_SECRET` environment variables (see below).

## Location

The file lives at the repository root, so end users can set values properly by
editing the repo:

- Default: `<REPO_PATH>/openspec-agent.json` (e.g. `/app/repo/openspec-agent.json`)
- The loader resolves it with `configPath(repoPath)` from `src/flags.ts`.
- The old sessions-directory `flags.json` is no longer read or written; it is
  ignored if present.

## Schema

The authoritative schema is [`openspec-agent.schema.json`](../openspec-agent.schema.json) at the
repository root. The file is a JSON object with two optional keys:

| Key | Type | Meaning |
| --- | --- | --- |
| `features` | object mapping feature name → boolean | Per-feature enable/disable toggles. A feature not listed here is enabled; set it to `false` to skip it entirely. Includes the built-in `webhook` flag. |
| `pollIntervalMs` | integer ≥ 0 | Poll frequency override in milliseconds. `0` disables polling entirely. When omitted, the agent uses the configured `POLL_INTERVAL` (default posture: hourly). |

Unknown keys are ignored with a warning. A `webhook` section left over from
the previous configuration layout is ignored with a warning naming
`WEBHOOK_SMEE_URL` / `WEBHOOK_SECRET` as the new location.

Example:

```json
{
  "features": {
    "status-dashboard": true,
    "webhook": true
  },
  "pollIntervalMs": 3600000
}
```

## Webhook feature flag

The `webhook` feature flag (default on) gates the smee listener: when it is
`false`, the listener does not start and incoming deliveries are ignored,
leaving the agent on the polling loop. Like all flags, it is re-read each
cycle, so it can be toggled without a restart. The listener's connection
values come from the environment, not from this file.

## Webhook configuration via environment variables

The smee listener is configured from two environment variables, read once at
startup:

| Variable | Meaning |
| --- | --- |
| `WEBHOOK_SMEE_URL` | The smee tunnel URL the listener connects to (e.g. `https://smee.io/your-channel`). |
| `WEBHOOK_SECRET` | The shared secret used to validate the `X-Hub-Signature-256` header of every delivery. Sensitive: provide it through the deployment environment (compose `.env` / orchestrator secrets); never commit it. |

When either variable is missing or empty, no listener starts and the agent
runs on polling alone — the same degradation as an absent webhook section in
the old config-file layout.

## Read behavior and fallbacks

The polling loop reads the file first each cycle, before any other work. A
missing or malformed file (unparsable JSON, wrong shape, or an invalid poll
interval) falls back to defaults — all features on, the configured
`POLL_INTERVAL` — with a warning logged. The config layer can never wedge
the agent.

> added: [2027.01.02](../CHANGELOG.md#20270102)

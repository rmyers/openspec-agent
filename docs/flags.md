# openspec-agent.json: polling and webhook control surface

`openspec-agent.json` is the single control surface for the agent's behavior:
feature enable/disable toggles, an optional poll frequency override, and the
webhook intake settings. It lets operators configure the agent by editing one
file in the repository — no environment variables are needed for flags or
webhooks.

## Location

The file lives at the repository root, so end users can set values properly by
editing the repo:

- Default: `<REPO_PATH>/openspec-agent.json` (e.g. `/app/repo/openspec-agent.json`)
- The loader resolves it with `configPath(repoPath)` from `src/flags.ts`.
- The old sessions-directory `flags.json` is no longer read or written; it is
  ignored if present.

## Schema

The authoritative schema is [`openspec-agent.schema.json`](../openspec-agent.schema.json) at the
repository root. The file is a JSON object with three optional keys:

| Key | Type | Meaning |
| --- | --- | --- |
| `features` | object mapping feature name → boolean | Per-feature enable/disable toggles. A feature not listed here is enabled; set it to `false` to skip it entirely. Includes the built-in `webhook` flag. |
| `pollIntervalMs` | integer ≥ 0 | Poll frequency override in milliseconds. `0` disables polling entirely. When omitted, the agent uses the configured `POLL_INTERVAL` (default posture: hourly). |
| `webhook` | object | Webhook intake settings: `smeeUrl` (the smee tunnel URL) and `webhookSecret` (the shared secret for `X-Hub-Signature-256` validation). When the section is absent or either value is missing, no listener starts and the agent runs on polling alone. |

Unknown keys are ignored with a warning.

Example:

```json
{
  "features": {
    "status-dashboard": true,
    "webhook": true
  },
  "pollIntervalMs": 3600000,
  "webhook": {
    "smeeUrl": "https://smee.io/your-channel",
    "webhookSecret": "your-webhook-secret"
  }
}
```

## Webhook feature flag

The `webhook` feature flag (default on) gates the smee listener: when it is
`false`, the listener does not start and incoming deliveries are ignored,
leaving the agent on the polling loop. Like all flags, it is re-read each
cycle, so it can be toggled without a restart.

## Secret handling

`webhook.webhookSecret` is sensitive. Keep it out of version control:
deployments that must not commit the secret should provide the file via a
mounted/overridden copy at deploy time (the file is read from the working
tree each cycle). The same applies to `smeeUrl` if your tunnel URL is not
public.

## Read behavior and fallbacks

The polling loop reads the file first each cycle, before any other work. A
missing or malformed file (unparsable JSON, wrong shape, or an invalid poll
interval) falls back to defaults — all features on, the configured
`POLL_INTERVAL`, and no webhook listener — with a warning logged. The config
layer can never wedge the agent.

> added: [2027.01.02](../CHANGELOG.md#20270102)

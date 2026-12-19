# flags.json: polling control surface

`flags.json` is the single control surface for the polling agent's behavior:
feature enable/disable toggles and an optional poll frequency override. It lets
operators turn polling off (or slow it down) without a redeploy of agent code.

## Location

The file lives in the shared sessions directory, which both containers mount,
so the dashboard container and the polling agent can read the same file:

- Default: `<SESSIONS_DIR>/flags.json` (e.g. `/app/.pi/sessions/flags.json`)
- The loader resolves it with `flagsPath(sessionsDir)` from `src/flags.ts`.

## Schema

The authoritative schema is [`flags.schema.json`](../flags.schema.json) at the
repository root. The file is a JSON object with two optional keys:

| Key | Type | Meaning |
| --- | --- | --- |
| `features` | object mapping feature name → boolean | Per-feature enable/disable toggles. A feature not listed here is enabled; set it to `false` to skip it entirely. |
| `pollIntervalMs` | integer ≥ 0 | Poll frequency override in milliseconds. `0` disables polling entirely. When omitted, the agent uses the configured `POLL_INTERVAL`. |

Unknown keys are ignored with a warning.

Example:

```json
{
  "features": {
    "status-dashboard": true,
    "post-merge-cleanup": false
  },
  "pollIntervalMs": 120000
}
```

## Read behavior and fallbacks

The polling loop reads the file first each cycle, before any other work. A
missing or malformed file (unparsable JSON, wrong shape, or an invalid
poll interval) falls back to defaults — all features on and the configured
`POLL_INTERVAL` — with a warning logged. The flags layer can never wedge the
agent.

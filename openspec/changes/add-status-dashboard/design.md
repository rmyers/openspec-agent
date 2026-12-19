# Design

## Context

The agent runs as a polling loop inside the `openspec-agent` container (`src/agent.ts`), with all state in files under the session directory. There is no human-facing view of that state, and no way to change polling behavior without editing environment variables and restarting the container. The issue asks for a small dashboard — vanilla JS, minimal dependencies — and a `flags.json` mechanism the polling agent reads first to decide which features to enable and at what frequency.

## Decision

### Dashboard: separate container, express + static vanilla JS

- The dashboard is its own service in `docker-compose.yml`, on the existing `openspec-network`. It never imports agent code and never participates in the polling loop — it is a pure reader of state files.
- `express` serves a single static page plus one JSON endpoint that aggregates the state the agent already writes (last poll time, poll interval, active issues, recent activity). No framework, no build step, no client-side dependencies beyond vanilla JS.
- Alternative considered: serving through the existing docsify CLI (already used for docs via `npm run docs`). Docsify can render markdown but cannot aggregate live JSON state without a custom plugin, so the express server is the primary approach; the docsify option is evaluated in task 2.3 and the rationale recorded before implementation locks in.

### flags.json: read first, every cycle

- `flags.json` lives at a path both containers can read (a shared volume or the session directory, decided during implementation; the compose file already mounts shared volumes).
- The polling loop reads it at the top of each cycle, before any other work:
  - `enabled` flags per feature — a disabled feature is skipped entirely.
  - An optional poll frequency override (milliseconds), including an explicit "off" value that halts polling.
- Missing or malformed file: fall back to the current defaults (`POLL_INTERVAL`, all features on) and log a warning — the dashboard/flags layer can never wedge the agent.

## Alternatives considered

- **Dashboard inside the agent container**: rejected — the issue explicitly asks for another container, and keeping the dashboard out of the agent loop preserves the "agent code is the only writer" invariant.
- **flags.json watched via file watcher**: rejected for now — reading it at the top of each poll cycle is simpler and resume-safe; a watcher adds lifecycle complexity for no operational gain at 60s poll intervals.

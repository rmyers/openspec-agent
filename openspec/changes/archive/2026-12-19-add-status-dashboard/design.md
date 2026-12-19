# Design

## Context

The agent runs as a polling loop inside the `openspec-agent` container (`src/agent.ts`), with all state in files under the session directory. There is no human-facing view of that state, and no way to change polling behavior without editing environment variables and restarting the container. The issue asks for a small dashboard — vanilla JS, minimal dependencies — and a `flags.json` mechanism the polling agent reads first to decide which features to enable and at what frequency.

## Decision

### Dashboard: separate container, express + static vanilla JS

- The dashboard is its own service in `docker-compose.yml`, on the existing `openspec-network`. It never imports agent code and never participates in the polling loop — it is a pure reader of state files.
- `express` serves a single static page plus one JSON endpoint that aggregates the state the agent already writes (last poll time, poll interval, active issues, recent activity). No framework, no build step, no client-side dependencies beyond vanilla JS.
- Alternative considered: serving through the existing docsify CLI (already used for docs via `npm run docs`). The full evaluation is recorded in task 2.3 below; the dedicated express server is the chosen approach.

### Task 2.3 evaluation: docsify CLI versus dedicated express server

The issue notes docsify "could be used or leveraged to view docs", so both
options were evaluated before implementation locked in.

**Option A — serve the dashboard through the existing docsify CLI.**
Docsify is a static-site renderer: `docsify serve` hands out markdown files and
an SPA shell renders them client-side. It has no server-side data layer — it
cannot read the agent's session state files (`evidence.json`, `flags.json`,
`memory.md`, per-issue session directories) and aggregate them into a status
view. To show live state it would need a custom plugin that fetches from an
API, but no such API exists without first building one — i.e. the express
server this option is meant to avoid. Additionally, the docsify binary lives in
the agent container's devDependencies (`npm run docs`), so using it would put
the dashboard inside the agent container, sharing the agent's lifecycle and
filesystem access, which contradicts the issue's explicit "another container"
requirement. Docsify also renders markdown, not structured data: the status
view needs typed fields (timestamps, issue numbers, activity entries) that
markdown templates would have to reconstruct by hand.

**Option B — dedicated express server (chosen).**
A small express server in its own container serves one JSON endpoint
(`/api/status`) that aggregates the agent's session state files, plus a static
vanilla-JS page. It is read-only by construction: the sessions volume is
mounted `:ro` in `docker-compose.yml`, and the server code only ever calls
`readFileSync`/`statSync`. Its dependency surface is one package (`express`),
with no build step and no client-side dependencies. It imports no agent code
and never participates in the polling loop, so starting or stopping the
dashboard cannot affect the agent.

**Decision: Option B.** Docsify is a static markdown renderer with no
server-side data aggregation; making it show live state would require a custom
plugin plus a separate API anyway — the same express server with extra steps —
and running it through the agent container's tooling would violate the
separation the issue asks for. The dedicated express server keeps the dashboard
a pure, isolated reader of state files.

### flags.json: read first, every cycle

- `flags.json` lives at a path both containers can read (a shared volume or the session directory, decided during implementation; the compose file already mounts shared volumes).
- The polling loop reads it at the top of each cycle, before any other work:
  - `enabled` flags per feature — a disabled feature is skipped entirely.
  - An optional poll frequency override (milliseconds), including an explicit "off" value that halts polling.
- Missing or malformed file: fall back to the current defaults (`POLL_INTERVAL`, all features on) and log a warning — the dashboard/flags layer can never wedge the agent.

## Alternatives considered

- **Dashboard inside the agent container**: rejected — the issue explicitly asks for another container, and keeping the dashboard out of the agent loop preserves the "agent code is the only writer" invariant.
- **Dashboard served through the docsify CLI**: rejected — see the task 2.3 evaluation above; docsify has no server-side data aggregation and would require a custom plugin plus a separate API, or would place the dashboard inside the agent container.
- **flags.json watched via file watcher**: rejected for now — reading it at the top of each poll cycle is simpler and resume-safe; a watcher adds lifecycle complexity for no operational gain at 60s poll intervals.

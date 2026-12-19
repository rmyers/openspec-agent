# Proposal

Issue: #15. Branch: `issue-15`.

## Why

Nobody outside a log file can tell what the agent is doing right now. There is no view of poll activity, queue state, or per-issue progress, and there is no way to slow the agent down without editing environment variables and restarting the container. Maintainers who watch the deployment want a simple, at-a-glance status page and a cheap way to tune polling behavior.

## What Changes

- **Status dashboard**: a small, standalone web page served by a new `dashboard` container — vanilla JS with minimal dependencies (`express` is fine), explicitly not part of the `agent.ts` loop. It shows the agent's current state: last poll time, poll interval, active issues, and recent activity.
- **Separate container**: the dashboard runs as its own service in `docker-compose.yml`, reading the same session state the agent writes; it never imports or modifies agent code.
- **flags.json feature/frequency control**: a `flags.json` file is the single knob for the polling agent. The polling loop reads it first each cycle to determine which features to enable and whether to adjust the poll frequency, so operators can turn polling off (or slow it) without a redeploy of agent code.
- **Docsleveraged option**: evaluate serving the dashboard through the existing docsify CLI (already used for docs) versus a dedicated express server, and pick one; the issue notes docsify "could be used or leveraged to view docs".

## Out of scope

- No changes to the evidence gate, manager/worker logic, or the agent's polling mechanics beyond reading `flags.json` for feature and frequency settings.
- No authentication, multi-user state, or write operations from the dashboard — it is read-only status.
- No new secrets or credentials; the dashboard reads local state files only.

## Capabilities

### New
- `status-dashboard`: what the dashboard shows, how it is served (its own container), and the read-only status contract.
- `polling-flags`: the `flags.json` schema and how the polling agent reads it to enable/disable features and set frequency.

## Impact

- Code: new dashboard service (express + static vanilla JS), `docker-compose.yml` (dashboard container), `src/agent.ts` / config loading (read `flags.json` for feature and frequency settings).
- Docs: `docs/architecture.md` (dashboard container, flags control), `CHANGELOG.md` entry.

## Approval

- status: accepted
- accepted-by: rmyers
- date: 2026-12-19


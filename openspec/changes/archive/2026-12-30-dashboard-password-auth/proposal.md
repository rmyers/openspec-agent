# Proposal

Issue: #19. Branch: `issue-19`.

## Why

The status dashboard (`dashboard/server.js`, container `openspec-dashboard`) is
currently open to anyone who can reach port 3001: `GET /api/status` and the
static console are served with no authentication at all. Issue #19 asks for the
dashboard to be secure — at minimum, the user must actually read and type in a
password before seeing any agent state.

## What Changes

- **Password-gated dashboard**: the express server gains an auth middleware
  that gates every route — the static console, `GET /api/status`, and the new
  login endpoint. The expected password is read from a `DASHBOARD_PASSWORD`
  environment variable (wired through `docker-compose.yml`).
- **Typed-password login console**: the console page shows a password form
  first; the user must type the password (no autocomplete, no token in the
  URL). On success the server issues an HttpOnly session cookie; the status
  view only loads after successful login.
- **Fail-closed when unconfigured**: if `DASHBOARD_PASSWORD` is missing or
  empty, the dashboard serves nothing (503) instead of running open — a
  misconfigured deploy must not silently expose agent state.
- **Safe comparison**: password checks use a timing-safe comparison; the
  password is never logged, never placed in a URL, and never returned by any
  endpoint.

## Out of scope

- No user accounts, multi-user roles, password rotation, or lockout/rate-limit
  policies — a single shared operator password only.
- No changes to the agent polling loop, the proxy, session state files, or the
  read-only status contract; the dashboard remains a pure reader.
- No TLS termination — that stays with whatever fronts the container.

## Capabilities

### Modified
- `status-dashboard`: the dashboard requires a typed password (from
  `DASHBOARD_PASSWORD`) before serving the console or the status API, and
  fails closed when no password is configured.

## Impact

- Code: `dashboard/server.js` (auth middleware, login endpoint, session
  cookie), `dashboard/public/index.html` + `app.js` (login form, gated status
  fetch), `docker-compose.yml` (`DASHBOARD_PASSWORD` env passthrough).
- Tests: node:test unit tests for the auth helpers and middleware in
  `dashboard/`.
- Docs: `docs/architecture.md` (status dashboard section), `docs/usage.md`
  (viewing the dashboard), `CHANGELOG.md`.

## Approval

- status: accepted
- accepted-by: rmyers
- date: 2026-12-30

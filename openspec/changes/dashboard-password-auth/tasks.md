# Tasks

## 1. Server-side password gate

- [x] 1.1 Add `DASHBOARD_PASSWORD` handling to `dashboard/server.js`: read the expected password from the environment, compare with a timing-safe comparison, and fail closed (503 on every route) when it is missing or empty; add a `POST /api/login` endpoint that verifies a typed password and issues an HttpOnly session cookie, plus an auth middleware that gates the static console and `GET /api/status`; verify with node:test unit tests covering correct password, wrong password, missing-password fail-closed, and gated routes

## 2. Typed-password login console

- [x] 2.1 Add a password login form to `dashboard/public/` (autocomplete disabled, password never placed in a URL) that posts to `/api/login` and only fetches and renders `/api/status` after a successful login; show a generic error on rejection; verify the console serves no status content before login

## 3. Deployment wiring and documentation

- [x] 3.1 Pass `DASHBOARD_PASSWORD` through the `dashboard` service in `docker-compose.yml`; update `docs/architecture.md` (status dashboard section) and `docs/usage.md` (viewing the dashboard) to describe the password gate and fail-closed behavior; update `CHANGELOG.md`

## 4. Verification

- [ ] 4.1 Run the dashboard unit tests, `npm run lint && npm run typecheck && npm test`, and `openspec validate dashboard-password-auth --strict`; verify all pass

## Workflow follow-up

- Archive the change after the project's review requirements are satisfied.
- Verify the archived result.

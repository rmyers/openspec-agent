# Tasks

## 1. flags.json contract and polling-agent integration

- [x] 1.1 Define the `flags.json` schema (feature toggles and poll frequency overrides) and document it; place it where both the dashboard container and the polling agent can read it
- [x] 1.2 Make the polling loop read `flags.json` first each cycle: honor feature enable/disable flags and the configured poll frequency, including turning polling off entirely; verify with unit tests in `src/test/` that defaults apply when the file is missing or malformed

## 2. Dashboard container (express + vanilla JS)

- [x] 2.1 Scaffold the dashboard as a separate container/service (not part of the `agent.ts` loop): express server serving a static vanilla-JS page, added to `docker-compose.yml` on the existing network
- [x] 2.2 Implement the read-only status view: last poll time, current poll interval, active issues, and recent activity, sourced from the agent's session state files; no writes and no agent imports
- [x] 2.3 Evaluate serving the dashboard through the existing docsify CLI versus the dedicated express server; record the chosen approach and rationale in the change's design notes

## 3. Documentation

- [ ] 3.1 Add a "Status dashboard" section to `docs/architecture.md` describing the dashboard container, the status contract, and the `flags.json` feature/frequency controls; update `docs/usage.md` with operator instructions
- [ ] 3.2 Update `CHANGELOG.md` with the new capability

## 4. Verification

- [ ] 4.1 Run `npm run lint && npm run typecheck && npm test` and `openspec validate add-status-dashboard --strict`; verify all pass

## Workflow follow-up

- Archive the change after the project's review requirements are satisfied.
- Verify the archived result.

# Tasks

## 1. Manager tool definitions

- [ ] 1.1 Add the manager toolset to `src/manager.ts` (or a new `src/tools/`
  module): `read_file`, `write_memory`, `record_signal`, `github` (typed
  proxy operations — comments, PR create/update, reactions, review reads,
  mark-ready — each tagged with issue attribution), `record_approval`,
  `manage_branch`, and `delete_session`; keep `delegate_to_worker` as-is;
  cover each tool's happy path and error path with node:test unit tests

## 2. Manager session allowlist

- [ ] 2.1 Configure the manager session in `src/agent.ts` with the explicit
  tool allowlist and no general-purpose shell tool (verify the Pi SDK's
  session tool-restriction mechanism); verify with a unit test that the
  manager session is created without bash

## 3. Manager prompt rewrite

- [ ] 3.1 Rewrite `buildManagerSystemPrompt` in `src/manager.ts` to reference
  the new tools instead of raw `gh api`, `git`, and `node -e` recipes (memory
  edits via `write_memory`, signals via `record_signal`, GitHub operations via
  `github`, approval recording via `record_approval`, cleanup via
  `manage_branch`/`delete_session`); keep the trust rules, intent categories,
  and decision procedure unchanged; update prompt unit tests

## 4. Worker rules relaxation

- [ ] 4.1 Update `buildWorkerSystemPrompt` in `src/worker.ts`: state the
  security-critical prohibitions explicitly (never check out, commit to,
  merge, rebase onto, or push `main`; never force-push `main`; never write
  repository files through the GitHub API) and explicitly permit committing
  and pushing the issue branch — including force-push of the issue's own
  branch — and proxy `gh` workflow calls; update worker prompt unit tests

## 5. Documentation

- [ ] 5.1 Document the manager tool allowlist and the worker access policy in
  `docs/architecture.md`; update `CHANGELOG.md`

## 6. Verification

- [ ] 6.1 Run `npm run lint && npm run typecheck && npm test` and
  `openspec validate 2027-01-02-manager-agent-tool-restriction --strict`;
  verify all pass

## Workflow follow-up

- Archive the change after the project's review requirements are satisfied.
- Verify the archived result.

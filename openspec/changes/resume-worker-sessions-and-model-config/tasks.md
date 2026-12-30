# Tasks

## 1. Worker session resume

- [x] 1.1 Switch `Agent.createWorkerSession` from `SessionManager.create` to `SessionManager.continueRecent` so each delegation continues the issue's most recent persisted session (new session only when the issue directory has none); add a unit test in `src/test/` proving a second delegation for the same issue resumes the first session's history (e.g. a fact stated in the first worker prompt is observed in the second session's context) — verify with `npm run test`
- [x] 1.2 Update the `delegate_to_worker` tool description and the manager prompt's context wording per design D2: the worker may carry compacted prior-stage context; the task prompt states the new instruction and unprocessed maintainer feedback verbatim and includes other context only when not known to be carried; update or add the tests in `src/test/manager.test.ts` asserting the new wording — verify with `npm run test`

## 2. Snapshot body filtering

- [x] 2.1 Add the pure `lastProcessedIssueCommentId(memory, issueNumber)` parser (id-only; `none`, timestamps, missing section, or unparseable values return null) and make `buildSnapshot` include a comment body only when its id exceeds that value, keeping the 20-comment cap and guard truncation check unchanged; unit-test the spec scenarios: processed bodies withheld, missing memory exposes bodies, unparseable value fails open, and no content is read for the decision — verify with `npm run test`

## 3. Model geometry configuration

- [ ] 3.1 Add `modelContextWindow` / `modelMaxTokens` to `AgentConfig` and the config loader (`MODEL_CONTEXT_WINDOW` / `MODEL_MAX_TOKENS`, positive-integer parse, default 128000/8192 with a logged fallback on missing/malformed values) and apply both to every model registered in `createModelRuntime`; unit-test defaults, overrides, and malformed-value fallback — verify with `npm run test`

## 4. Documentation

- [ ] 4.1 Update `docs/architecture.md` (worker session lifecycle: resume + compaction now feeds the next stage; snapshot body policy), `docs/usage.md` (new env vars), and `CHANGELOG.md`; verify by re-reading the sections against the final implementation

## 5. Verification

- [ ] 5.1 Run `npm run lint && npm run typecheck && npm test` and `openspec validate resume-worker-sessions-and-model-config --strict`; verify all pass

## Workflow follow-up

- Open the draft PR with the OpenSpec artifacts for maintainer review; proposal approval is recorded in `proposal.md`.
- Archive the change after the project's review requirements are satisfied.
- Verify the archived result.

# Tasks

## 1. Implementation

- [x] 1.1 Add pure helper `buildStageCompactionInstructions(stage)` to `src/agent.ts` returning stage-specific compaction instructions for `"propose"` and `"apply"`, and add unit tests for it in `src/test/agent.test.ts`; verify with `npm run build && npm test`
- [x] 1.2 Call `session.compact(buildStageCompactionInstructions("propose"))` in `runProposeWorkflow` after reading the assistant response and before `session.dispose()`, wrapped in try/catch that logs failures without rethrowing; verify with `npm run typecheck`
- [x] 1.3 Call `session.compact(buildStageCompactionInstructions("apply"))` in `runApplyWorkflow` after the apply prompt completes and before `session.dispose()`, wrapped in try/catch that logs failures without rethrowing; verify with `npm run typecheck`

## 2. Documentation and Verification

- [x] 2.1 Update the Session Management section of `docs/architecture.md` to describe stage-boundary compaction (which stages compact, failure tolerance, archive skip)
- [ ] 2.2 Run `npm run lint`, `npm run typecheck`, `npm run build`, and `npm test`; fix any issues found

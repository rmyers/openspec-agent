# Tasks

## 1. Model runtime and config

- [ ] 1.1 Add manager model resolution (`smallModelName ?? modelName`) and extend `createModelRuntime` to register both `MODEL_NAME` and `SMALL_MODEL_NAME` on the `openspec-proxy` provider; verify with unit tests for resolution/fallback and `npm run typecheck && npm run lint`
- [ ] 1.2 Update `docs/usage.md` env table and Model Selection section to state `SMALL_MODEL_NAME` is now used by the manager session (fallback to `MODEL_NAME`); verify the documented behavior matches 1.1

## 2. Memory file (agent-memory)

- [ ] 2.1 Implement memory.md seeding at `.pi/sessions/memory.md` (create template with per-issue section format when missing, never overwrite); verify with unit tests: seeding creates the file, existing content is preserved
- [ ] 2.2 Document the memory.md format (phase, last processed comment, pending work, last error per issue) in `docs/architecture.md`; verify the section matches the seeded template from 2.1

## 3. Manager tools (pi-session-management)

- [ ] 3.1 Implement the `delegate_to_worker` SDK extension tool: creates the per-issue worker session (main model, `.pi/sessions/<n>/`, attribution extension), runs the task prompt, returns assistant text or error string; verify with unit tests using a stubbed session factory (success and failure paths)
- [ ] 3.2 Implement `post_comment`, `commit_status`, and `push_branch` mechanism tools for the manager, reusing the existing ghApi/commitState/pushBranch logic; verify with unit tests covering gh API argument construction and git command building
- [ ] 3.3 Ensure worker sessions carry `X-Issue-Number` attribution while the manager session sends unattributed requests; verify by extending the existing attribution tests in `src/test/agent.test.ts`

## 4. Manager loop (manager-loop, workflow gating)

- [ ] 4.1 Build the per-cycle snapshot (open agent-labeled issues, maintainer-filtered comments capped to the most recent 20 per issue, memory contents) and the manager system prompt encoding decision rules: consult memory, act only on unprocessed input, delegate or wait, record outcomes, checkpoint with `agent-status:` tags; verify with unit tests for snapshot building (filtering, capping)
- [ ] 4.2 Wire the manager session into `pollOnce`, replacing `processIssue` label/state branching; delete `runProposeWorkflow`, `runApplyWorkflow`, `runArchiveWorkflow`, `resumeFromState`, and the unconditional comment path; verify `npm run build && npm test` passes with updated integration tests
- [ ] 4.3 Add the reconstruct-on-loss instruction path: when memory.md is missing or corrupted, the manager rebuilds entries from GitHub issue state and branch `agent-status:` tags before deciding; verify with an integration test scenario (memory file deleted → next cycle reconstructs and takes no duplicate action)

## 5. Integration verification

- [ ] 5.1 Add an end-to-end integration test for the idempotency bug: issue already proposed with no new maintainer comments → manager takes no action, posts no comment, delegates nothing; verify the test fails against the old flow and passes with the new loop
- [ ] 5.2 Run `npm run lint && npm run typecheck && npm test` and update `docs/architecture.md` workflow diagram for the manager/worker/memory architecture; verify all commands pass and the diagram matches design.md

## Workflow follow-up

- Archive the change after the project's review requirements are satisfied.
- Verify the archived result.

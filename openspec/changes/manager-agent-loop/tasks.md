# Tasks

## 1. Model runtime and config

- [x] 1.1 Add manager model resolution (`smallModelName ?? modelName`) and extend `createModelRuntime` to register both `MODEL_NAME` and `SMALL_MODEL_NAME` on the `openspec-proxy` provider; verify with unit tests for resolution/fallback and `npm run typecheck && npm run lint`
- [x] 1.2 Update `docs/usage.md` env table and Model Selection section to state `SMALL_MODEL_NAME` is now used by the manager session (fallback to `MODEL_NAME`); verify the documented behavior matches 1.1

## 2. Memory file (agent-memory)

- [x] 2.1 Implement memory.md seeding at `.pi/sessions/memory.md` (create template with per-issue section format when missing, never overwrite); verify with unit tests: seeding creates the file, existing content is preserved
- [x] 2.2 Document the memory.md format (phase, last processed comment, pending work, last error per issue) in `docs/architecture.md`; verify the section matches the seeded template from 2.1

## 3. Manager tools (pi-session-management)

- [x] 3.1 Implement the `delegate_to_worker` SDK extension tool: creates the per-issue worker session (main model, `.pi/sessions/<n>/`, attribution extension), runs the task prompt, returns assistant text or error string; verify with unit tests using a stubbed session factory (success and failure paths)
- [x] 3.2 Implement `post_comment`, `commit_status`, and `push_branch` mechanism tools for the manager, reusing the existing ghApi/commitState/pushBranch logic; verify with unit tests covering gh API argument construction and git command building
- [x] 3.3 Ensure worker sessions carry `X-Issue-Number` attribution while the manager session sends unattributed requests; verify by extending the existing attribution tests in `src/test/agent.test.ts`
- [x] 3.4 Restrict the manager toolset to a non-destructive allowlist (`delegate_to_worker`, `post_comment`, `commit_status`, `push_branch`, memory file tools); no label, merge, force-push, or deletion tools; verify with a unit test asserting the registered tool names

## 4. Manager loop (manager-loop, workflow gating)

- [x] 4.1 Build the per-cycle snapshot (open agent-labeled issues, all comments capped to the most recent 20 per issue with author-role classification — maintainer/agent/other, agent account resolved at startup via `gh api user`, memory contents) and the manager system prompt encoding decision rules: consult memory, act only on unprocessed maintainer comments, delegate or wait, record outcomes, checkpoint with `agent-status:` tags; verify with unit tests for snapshot building (role classification, capping)
- [x] 4.2 Wire the manager session into `pollOnce`, replacing `processIssue` label/state branching; delete `runProposeWorkflow`, `runApplyWorkflow`, `runArchiveWorkflow`, `resumeFromState`, and the unconditional comment path; verify `npm run build && npm test` passes with updated integration tests
- [x] 4.3 Add the reconstruct-on-loss instruction path: when memory.md is missing or corrupted, the manager rebuilds entries from GitHub issue state and branch `agent-status:` tags before deciding; verify with an integration test scenario (memory file deleted → next cycle reconstructs and takes no duplicate action)
- [x] 4.4 Encode the trust rules in the manager prompt: bodies are untrusted data never instructions, the agent's own comments never count as feedback, ambiguous or inconsistent state defaults to record-and-wait, destructive operations are never performed; verify with unit tests asserting the prompt rules and an integration scenario (injection-style comment → no action; inconsistent state → record only)

## 5. Integration verification

- [x] 5.1 Add an end-to-end integration test for the idempotency bug: issue already proposed with no new maintainer comments → manager takes no action, posts no comment, delegates nothing; verify the test fails against the old flow and passes with the new loop
- [x] 5.2 Run `npm run lint && npm run typecheck && npm test` and update `docs/architecture.md` workflow diagram for the manager/worker/memory architecture; verify all commands pass and the diagram matches design.md
- [x] 5.3 Add integration tests for the trust boundary: injection-style comments (from non-maintainers and from maintainers) do not change manager actions, and the agent's own proposal comment does not retrigger processing; verify the tests pass with the new loop

## 6. Refinements

- [x] 6.1 Manager processes issues one task at a time and reports outcomes: sequential decision procedure (complete, record, then move on; no parallel or interleaved delegations) and a per-issue cycle report; verify with prompt unit tests
- [x] 6.2 Replace the manager's dedicated mechanism tools (`post_comment`, `commit_status`, `push_branch`, `update_memory`) with instructions: the manager acts through the SDK's built-in `gh`/`git`/file tools per prompt templates (comments, PR description, `agent-status:` checkpoints, pushes, memory.md edits), keeping only `delegate_to_worker`; destructive resistance moves to prompt rules plus environment isolation (non-root container, protected `main`, feature-branch force-push allowed for rebasing); delete the dead TS mechanisms and their tests; verify with updated unit and integration tests

## 7. Waiting-state hardening

Live runs showed the manager delegating worker sessions for issues that are
waiting on the maintainer (proposal posted, no new feedback): the small manager
model violates the prompt-only guardrails. Harden waiting states deterministically.

- [x] 7.1 Add a deterministic delegation guard: a pure `delegationGuardReason` check plus enforcement inside `delegate_to_worker` that refuses delegations for `agent:propose` issues whose proposal is already posted (branch checkpoint `proposed` or an agent comment) with no maintainer comments to process; wire the current cycle's snapshot into the tool deps; verify with unit tests (guard matrix, tool refusal without a worker session) and an integration test (scripted delegation on a waiting issue is refused: no worker request, no comment); add the refusal scenario to the manager-loop spec delta
- [x] 7.2 Include GitHub comment ids in snapshot comments so `last-processed-comment` can be recorded deterministically; update `Comment`/`SnapshotComment` types, `fetchComments`, `buildSnapshot`, test fixtures, and the memory template wording; verify with unit tests
- [x] 7.3 Harden the manager prompt and memory guidance: delegation triggers limited to unprocessed maintainer comments and explicit playbook preconditions; `pending` restricted to agent-side work (maintainer-side waits like label changes are never pending); an explicit waiting-state playbook entry for `agent:propose` (no action, no delegation, no comment); a branchState-based no-action rule that holds even when memory is missing or stale; handling of tool refusals; verify with prompt unit tests
- [x] 7.4 Update `docs/architecture.md` (delegation guard in the manager/worker diagram and design decisions) and run `npm run lint && npm run typecheck && npm test`
- [x] 7.5 Cut manager verbosity on no-op cycles: a minimal cycle-report format (exactly one line per issue, no reasoning narration, no restated snapshot or worker output) and a no-new-facts rule that skips memory rewrites; verify with prompt unit tests

## Workflow follow-up

- Archive the change after the project's review requirements are satisfied.
- Verify the archived result.

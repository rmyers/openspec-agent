# Tasks

## 1. Evidence collection (src/evidence.ts)

- [ ] 1.1 Build the GraphQL evidence query and response parsing: a field-selected query (issue numbers, label names, comment `databaseId`/author/createdAt, PR number/state/merged/headRefName/headRefOid, `issue-*` refs) POSTed through the existing `buildGhApiArgs` plumbing (`gh api <proxy>/graphql -X POST --input -`), parsed into an `Evidence` type with PRs matched to issues by `headRefName == "issue-<n>"`; verify with unit tests for query field selection, response parsing edge cases (null comment authors, missing PRs/branches), and PR↔issue matching
- [ ] 1.2 Extend local branch evidence: `readBranchState` captures local and remote shas plus the latest `agent-status:` tag, merged into the evidence per agent-labeled issue; verify with unit tests for sha/tag parsing and missing branches
- [ ] 1.3 Implement evidence.json persistence in `SESSIONS_DIR`: system-owned schema (`version`, `issues` only), read returns null when missing or unparseable, write stores observed evidence; verify with unit tests for round-trip, corrupt-file, and missing-file behavior

## 2. Gate and poll wiring

- [ ] 2.1 Implement the pure `evaluateGate(previous, fresh)` returning fire decision plus reasons: fires on missing/corrupt previous evidence, agent-labeled issue added/removed, label set change, new maintainer-role comment id, PR state/merged change, or manager signal keys in the previous file; never fires on agent-produced changes (agent comment ids, branch/PR shas, `lastStatus`); verify with a unit test covering the full trigger matrix
- [ ] 2.2 Add a `POST /graphql` handler to the test harness fake GitHub serving an evidence fixture derived from the harness state; verify the existing integration tests still pass with it in place
- [ ] 2.3 Wire the gate into `pollOnce`: fetch evidence, load previous file, evaluate the gate; when firing, build the snapshot (REST full details, memory, branch states, fresh evidence, signals), write observed evidence, then run the manager cycle; when skipping, log one line with the gate reasons and write observed evidence; update `docs/architecture.md` polling section for the evidence flow and gate triggers; verify with integration tests that an idle poll makes zero manager LLM requests and a new maintainer comment fires exactly one cycle carrying the comment

## 3. Manager wake-up signals

- [ ] 3.1 Add `evidence` and `managerSignals` to the manager snapshot and prompt: Environment write scope becomes memory.md plus evidence.json signals; document the convention (on worker failure or pending agent-side work write `signals: {"<issue>": "<reason>"}` into evidence.json; the system consumes signals by rewriting observed evidence before each cycle; memory.md remains the fine-grained record); update `docs/architecture.md` with the signal lifecycle and write ordering; verify with prompt unit tests
- [ ] 3.2 Verify the signal loop end to end: an integration test where a scripted manager writes a signal via a bash turn, the next `testPollOnce` fires with no GitHub changes, the snapshot carries the signal, and the evidence file is rewritten without it; a resolved manager (no new signal) makes the following poll skip; verify both scenarios pass

## 4. Integration verification

- [ ] 4.1 Run `npm run lint && npm run typecheck && npm test` and `openspec validate evidence-gated-polling --strict`; verify all pass

## Workflow follow-up

- Archive the change after the project's review requirements are satisfied.
- Verify the archived result.

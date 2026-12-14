# Tasks

## 1. Evidence collection (src/evidence.ts)

- [x] 1.1 Build the GraphQL evidence query v2 and response parsing: field-selected query for issue numbers, label names, issue comment `databaseId`/author/createdAt, PR comments `databaseId`/author/createdAt, PR number/state/merged/reviewDecision/headRefName/headRefOid (PRs matched to issues by `headRefName == "issue-<n>"`), and `issue-*` refs, POSTed through the existing `buildGhApiArgs` plumbing (`gh api <proxy>/graphql -X POST --input -`), parsed into an `Evidence` type; verify with unit tests for query field selection, parsing edge cases (null authors, missing PRs/branches/reviews), and PR↔issue matching
- [x] 1.2 Extend local branch evidence: `readBranchState` captures local and remote shas plus the latest `agent-status:` tag, merged into the evidence per in-scope issue; verify with unit tests for sha/tag parsing and missing branches
- [x] 1.3 Implement evidence.json persistence in `SESSIONS_DIR`: system-owned schema (`version`, `issues` only), read returns null when missing or unparseable, write stores observed evidence; verify with unit tests for round-trip, corrupt-file, and missing-file behavior

## 2. Gate and poll wiring

- [x] 2.1 Implement the pure `evaluateGate(previous, fresh)` returning fire decision plus reasons: fires on missing/corrupt previous evidence, in-scope issue added/removed, new maintainer-role comment id on issue or PR, `reviewDecision` change, PR state/merged change, or manager signal keys in the previous file; never fires on agent-produced changes (agent comment ids, branch/PR shas, `lastStatus`); verify with a unit test covering the full trigger matrix
- [x] 2.2 Add a `POST /graphql` handler to the test harness fake GitHub serving an evidence fixture derived from the harness state, including PR fixtures with review decisions; verify the existing integration tests still pass with it in place
- [x] 2.3 Wire the gate into `pollOnce`: fetch evidence, load previous file, evaluate the gate; when firing, build the snapshot (REST full details, memory, branch states, fresh evidence, signals), write observed evidence, then run the manager cycle; when skipping, log one line with the gate reasons and write observed evidence; update `docs/architecture.md` polling section for the evidence flow and gate triggers; verify with integration tests that an idle poll makes zero manager LLM requests, a new maintainer issue comment fires exactly one cycle, and a reviewDecision change to APPROVED fires exactly one cycle

## 3. Single label and snapshot

- [x] 3.1 Switch the in-scope check to the `agent` label with legacy `agent:*` compatibility (phase never derived from labels), add PR fields (number, state, merged, reviewDecision) to snapshot issues from evidence, and update the memory template with `last-processed-issue-comment`, `last-processed-pr-comment`, and `last-review-decision` fields; verify with unit tests for the label check, snapshot PR fields, and template seeding

## 4. Manager intent playbook

- [x] 4.1 Rework the manager system prompt for the intent-driven workflow: phase derivation from memory and GitHub state; bounded intent categories with examples (revision feedback, apply intent, PR change request, PR approval); ambiguous intent records and waits; PR interaction rules (change request revises implementation, approval verifies the maintainer via `gh api` reviews then delegates archive); trust and classification rules extended to PR comments; memory guidance for the new fields; verify with prompt unit tests
- [x] 4.2 Rework the delegation guard for both waiting states: refuse when an `agent`-labeled issue has a posted proposal with no maintainer comments, or a `pr-ready` checkpoint with no maintainer PR interaction and no review decision; never refuse unprovable states; verify with unit tests covering both waiting states and the allow cases
- [x] 4.3 Update `docs/architecture.md` with the new state machine (single label, intent-driven transitions, PR-driven archive) and the signal lifecycle; verify the diagram matches design.md

## 5. Integration verification

- [ ] 5.1 Verify the signal loop end to end: an integration test where a scripted manager writes a signal via a bash turn, the next `testPollOnce` fires with no GitHub changes, the snapshot carries the signal, and the evidence file is rewritten without it; a resolved manager (no new signal) makes the following poll skip; verify both scenarios pass
- [ ] 5.2 Run `npm run lint && npm run typecheck && npm test` and `openspec validate evidence-gated-polling --strict`; verify all pass

## Workflow follow-up

- Archive the change after the project's review requirements are satisfied.
- Verify the archived result.

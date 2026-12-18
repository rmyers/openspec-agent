# Tasks

## 1. Memory fields for reaction state (src/memory.ts)

- [x] 1.1 Add `last-reacted-issue-comment`, `last-reacted-pr-comment`, and `last-reacted-pr-review-comment` fields to `MEMORY_TEMPLATE` in `src/memory.ts`, documented as GitHub comment/review ids the agent has already acknowledged with a reaction (or `"none"`), and state that unknown reaction state is never assumed to mean "already reacted"; verify with unit tests in `src/test/memory.test.ts` that the template seeds all three fields and that existing entries parse unchanged

## 2. Manager acknowledgement playbook (src/manager.ts)

- [ ] 2.1 Extend the manager system prompt with the acknowledgement rules: react `:eyes:` to the issue or the triggering comment when picking up work (first proposal, revision feedback, apply intent, PR change request), react individually to processed PR conversation comments, inline review comments, and `CHANGES_REQUESTED` reviews, never react to the agent's own comments or non-maintainer comments, and never re-react to an id recorded in memory; include the exact proxy calls (`gh api -X POST <proxy>/repos/<owner>/<repo>/issues/<n>/reactions -f content=eyes`, `.../issues/comments/<id>/reactions`, `.../pulls/comments/<id>/reactions`, `.../pulls/reviews/<id>/reactions`, each with `-H "X-Issue-Number: <n>"`); verify with prompt unit tests in `src/test/manager.test.ts`
- [ ] 2.2 Extend the manager system prompt with the voice and refusal rules: respond to feedback point by point naming the comment answered, friendly lightly playful tone with exact technical content, and on decline or disagreement state precisely what is wrong, which constraint applies (scope, spec, safety, trust rules, maintainer authorization), and what was done instead — never refuse silently; verify with prompt unit tests covering the decline, incorrect-comment, and non-maintainer cases
- [ ] 2.3 Update the memory guidance in the manager prompt to record reacted identifiers alongside processed comment ids, and state that a failed reaction is logged and not recorded as processed; verify with prompt unit tests

## 3. Worker acknowledgement and voice rules (src/worker.ts)

- [ ] 3.1 Add the acknowledgement and voice rules to `buildWorkerSystemPrompt`: when a task's input is a maintainer comment or review, acknowledge it with a `:eyes:` reaction through the proxy before or alongside the response, answer that feedback directly rather than posting a generic status, keep a friendly banter tone, and state the exact reason for any declined request or incorrect feedback; verify with unit tests in `src/test/worker.test.ts`

## 4. Documentation

- [ ] 4.1 Add an "Acknowledgement and voice" section to `docs/architecture.md` describing the reaction contract (when the agent reacts, which endpoints, idempotency via memory fields) and the response/refusal rules; update `CHANGELOG.md`

## 5. Verification

- [ ] 5.1 Run `npm run lint && npm run typecheck && npm test` and `openspec validate acknowledge-comments --strict`; verify all pass

## Workflow follow-up

- Archive the change after the project's review requirements are satisfied.
- Verify the archived result.

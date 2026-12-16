# Tasks

## 1. Manager prompt — propose-phase PR workflow

- [ ] Update `buildManagerSystemPrompt` in `src/manager.ts`: intent categories (apply intent on PR comment/approval; PR revision feedback during propose), playbook (propose ends with draft PR + summary comment; apply starts on the existing PR), PR interaction rules, phase derivation (`pr-created` during propose = awaiting apply intent)
- [ ] Extend the delegation guard: proposal posted + draft PR open + no unprocessed maintainer input → refuse
- [ ] Update `src/test/manager.test.ts` prompt and guard assertions

## 2. Draft PR creation and issue summary comment

- [ ] Playbook step: after `agent-status: proposed`, open the draft PR via `gh api` (title references the issue; body = proposal summary + task checklist + "Resolves #<n>"), checkpoint `agent-status: pr-created`, push
- [ ] Issue comment becomes summary + PR link + "feedback belongs on the PR" reminder
- [ ] Update tests

## 3. Apply stage on the existing PR

- [ ] Playbook: apply intent (PR comment or `APPROVED` review at proposal stage) → run `/openspec-apply-change` on the existing branch/PR; open a PR only if missing (legacy issues); never open a second PR
- [ ] Distinguish `APPROVED` at proposal stage (→ apply) vs `pr-ready` (→ archive)
- [ ] Update `src/test/manager.test.ts`

## 4. Evidence gate — draft PR is agent output

- [ ] Verify `src/evidence.ts`: a draft PR appearing for a tracked branch never fires the gate; PR-replacement logic stays sound
- [ ] Add/extend `src/test/evidence-gating.test.ts` and harness fixtures

## 5. Rejection path

- [ ] PR closed without merge → record + wait; never reopen or re-delegate (manager prompt, guard, tests)

## 6. Docs and changelog

- [ ] Update `docs/architecture.md` workflow state machine diagram and waiting-state paragraph
- [ ] On release: move the draft-pr-first entry in `CHANGELOG.md` from Unreleased to a new CalVer version; bump `package.json`

## 7. Verify

- [ ] `npm run lint && npm run typecheck && npm test`

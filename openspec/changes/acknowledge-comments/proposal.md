# Proposal

## Why

The agent is silent until it has something to say. When the manager picks up an issue or feedback and spawns a worker, nothing signals the work was seen — a maintainer cannot tell "ignored" from "queued". Review comments fare worse: the only acknowledgement is whatever the eventual implementation comment says — a non-sequitur.

The fix is behavioral: acknowledge with a `:eyes:` reaction the moment work is picked up, acknowledge review comments the same way, and reply directly to feedback. The bot should be friendly and a little playful, and say exactly why when it disagrees with a review comment or refuses a change.

Issue: #11. Branch: `issue-11`.

## What Changes

- **Pickup acknowledgement**: when the manager acts on an issue — first proposal, revision feedback, apply intent, PR change request — it reacts `:eyes:` to the issue or triggering comment through the proxy with issue attribution, no later than the outcome comment.
- **Review-comment acknowledgement**: maintainer PR conversation comments, inline review comments, and change-requesting reviews are each reacted to individually.
- **Idempotent reactions**: memory records reacted comment/review identifiers per issue, so a recorded id is never re-reacted to and a re-poll posts nothing. A failed reaction is logged and neither blocks nor repeats work.
- **Direct responses**: comments responding to feedback address it point by point, naming the comment answered.
- **Voice and refusals**: agent-authored comments use friendly banter — warm, brief, willing to joke — without losing precision. When a review comment is wrong or a change is refused — out of scope, unsafe, contradicts the spec, or non-maintainer — the response states what is wrong, which constraint applies, and what was done instead.
- **Worker rules**: the worker system prompt gains the same acknowledgement and voice rules.

## Out of scope

- No reaction types beyond `:eyes:`; none on the agent's own or non-maintainer comments.
- No changes to the evidence gate, polling cadence, phase machine, or delegation guard — a reaction never fires the gate or justifies delegation.
- No changes to label handling, archive/merge behavior, or proxy credential injection — reactions ride the existing `gh api` passthrough.
- No sentiment analysis or review summaries; tone is prompt-level guidance.

## Capabilities

### New
- `agent-reactions`: when and how the agent acknowledges work with reactions — pickup, review comments, idempotency, failure handling.

### Modified
- `manager-loop`: acknowledge picked-up work with a reaction while delegating; respond directly to feedback; friendly voice with explicit reasons on refusal.
- `workflow-apply`: review feedback acknowledged per comment and answered point by point, with stated reasons for declines.
- `agent-memory`: entries record reacted comment identifiers so reactions are not repeated across cycles and restarts.

## Impact

- Code: `src/manager.ts` (prompt), `src/worker.ts` (worker rules), `src/memory.ts` (template fields).
- Tests: prompt unit tests for the acknowledgement, voice, and refusal rules; memory template tests.
- Docs: `docs/architecture.md` gains an "Acknowledgement and voice" section; `CHANGELOG.md` updated.
- Runtime: a couple of extra `gh api` POSTs per processed comment; no new credentials.

## Approval

- status: accepted
- accepted-by: rmyers
- date: 2026-12-18

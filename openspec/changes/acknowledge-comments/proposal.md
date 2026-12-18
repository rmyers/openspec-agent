# Proposal

## Why

The agent is silent until it has something to say. When the manager picks up a new issue or maintainer feedback and spawns a worker, nothing signals that the work was seen — a maintainer cannot tell "ignored" from "queued". Review comments are worse: feedback arrives and the only acknowledgement is whatever the eventual implementation comment happens to say, which reads as a non-sequitur and leaves no trace that the comment was processed.

The fix is small and behavioral: acknowledge with a `:eyes:` reaction the moment work is picked up, acknowledge review comments the same way, and reply directly to the feedback rather than around it. Tone matters too — the bot should be friendly and a little playful, and when it disagrees with a review comment or refuses a change it should say exactly why instead of going quiet.

Issue: #11. Branch: `issue-11`.

## What Changes

- **Pickup acknowledgement**: when the manager acts on an issue — first proposal, revision feedback, apply intent, PR change request — it adds a `:eyes:` reaction to the issue or the triggering comment, through the proxy with issue attribution, no later than the comment reporting the outcome.
- **Review-comment acknowledgement**: maintainer PR conversation comments, inline review comments, and change-requesting reviews are each reacted to individually when picked up.
- **Idempotent reactions**: memory records reacted comment/review identifiers per issue. An id already recorded, or a comment already carrying the agent's reaction, is never re-reacted to; a re-poll with no new input posts nothing. A failed reaction is logged and does not block or repeat the work.
- **Direct responses**: comments responding to feedback address that feedback point by point, naming the comment answered, instead of posting a generic status update.
- **Voice and refusals**: agent-authored comments use friendly banter — warm, brief, willing to joke — without losing precision. When a review comment is wrong or a change is refused (out of scope, unsafe, contradicts the spec, or requested by a non-maintainer), the response states what is wrong, which constraint applies, and what was done instead.
- **Worker rules**: the worker system prompt gains the same acknowledgement and voice rules for comments and PR replies it posts.

## Out of scope

- No reaction types beyond `:eyes:` for acknowledgement; no reactions to the agent's own comments or non-maintainer comments.
- No changes to the evidence gate, polling cadence, phase machine, or delegation guard — a reaction never fires the gate and never justifies delegation by itself.
- No changes to label handling, archive/merge behavior, or proxy credential injection (reactions ride the existing `gh api` passthrough).
- No sentiment analysis or review summaries; tone is prompt-level guidance, not a new module.
- No back-dating of reactions to existing comments.

## Capabilities

### New Capabilities
- `agent-reactions`: when and how the agent acknowledges work with reactions — pickup, review comments, idempotency, and failure handling.

### Modified Capabilities
- `manager-loop`: acknowledge picked-up work with a reaction while delegating; respond directly to feedback; friendly banter voice with explicit reasons on disagreement or refusal.
- `workflow-apply`: review feedback acknowledged per comment and answered point by point, with stated reasons for declines.
- `agent-memory`: entries record reacted comment identifiers so reactions are not repeated across cycles and restarts.

## Impact

- Code: `src/manager.ts` (prompt playbook), `src/worker.ts` (worker rules), `src/memory.ts` (template fields).
- Tests: prompt unit tests for the acknowledgement, voice, and refusal rules; memory template tests for the new fields.
- Docs: `docs/architecture.md` gains an "Acknowledgement and voice" section; `CHANGELOG.md` updated.
- Runtime: one or two extra `gh api` POSTs per processed comment through the existing proxy; no new credentials or poll cost.

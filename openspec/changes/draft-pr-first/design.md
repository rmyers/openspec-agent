# Design

## Context

The propose phase ends with a comment on the issue; the OpenSpec change artifacts sit on a pushed branch that nobody reviews as a diff. The first pull request appears only after the maintainer comments apply intent on the issue. The PR feedback machinery (conversation comments, inline reviews, `reviewDecision`) already exists in the evidence gate and manager classification but is idle during propose.

## Problem

- The proposal — the thing under discussion — is issue-comment text; the real artifacts (spec deltas, design, tasks) are invisible as a reviewable diff.
- Proposal feedback happens in a channel with no review machinery; the natural surface (PR diff, inline comments, reviews) arrives only after implementation starts.
- Two feedback surfaces split the conversation; maintainers must remember "apply this change" on the issue.

## Decision Drivers

- One surface where a maintainer reviews and steers the whole change.
- Artifacts reviewable as a diff from day one.
- Reuse the existing evidence-gate and intent-classification machinery.
- The issue remains the trigger and tracking unit ("Resolves #<n>").
- Idempotence and resume safety keep holding (memory.md + `agent-status:` checkpoints).

## Options Considered

### A — Status quo: proposal comment on the issue, PR only at apply

Pros: issue stays the single discussion surface; no PR noise for ideas that never get implemented; every spec, guard, and memory rule is already built around it.
Cons: proposal artifacts not reviewable as a diff; feedback split across issue and PR; apply requires the magic phrase; PR machinery idle during propose.

### B — Draft PR first, PR-centric (chosen)

Open a draft PR from `issue-<n>` at the end of propose carrying the change artifacts. All proposal feedback happens on the PR; apply is triggered from the PR; implementation continues on the same branch/PR.
Pros: single surface for the whole lifecycle; diff-reviewable artifacts immediately; reuses the PR feedback machinery; natural GitHub workflow; issue stays the trigger.
Cons: PR noise for rejected proposals (needs a close-without-merge path); a draft PR with only spec files may surprise; state machine changes (`pr-created` moves into propose); guards must treat "PR exists during propose" as normal.

### C — Draft PR first, dual surface (compatibility variant)

Same as B, but issue comments keep working during propose and the issue gets a summary comment linking to the PR.
Pros: gentle migration; issue stays discoverable.
Cons: two surfaces can drift; more channels to dedupe. → Adopted as a compatibility layer on top of B: issue comments remain processed; the PR is primary.

### D — Explicit commands on the PR (`/agent apply`, `/agent revise <text>`)

Pros: deterministic, easy to guard.
Cons: less natural; diverges from the bounded intent categories; commands in untrusted bodies still need the trust rules. Could layer on later if natural-language classification proves noisy.

### E — Hybrid: no PR until first engagement

Keep the issue comment; open the draft PR on first maintainer feedback instead of waiting for apply intent.
Pros: no PR noise for untouched ideas; smallest change.
Cons: artifacts invisible until someone comments; two triggers to reason about.

### F — GitHub App / checks-based flow

Pros: strongest governance.
Cons: much more infrastructure (App registration, check runs, branch protection); out of scope for the current single-repo token design. Noted for completeness.

## Decision

Option B, with option C's compatibility layer: the PR is the primary surface; issue comments remain processed during propose.

### Sub-decisions

1. **Checkpoint sequence**: worker commits artifacts + pushes → manager opens the draft PR → manager commits `agent-status: pr-created` + pushes → manager posts the issue summary comment (links to the PR). The tag set is unchanged; `proposed` still marks "proposal artifacts committed", `pr-created` now happens during propose. Alternative (a new `proposal-pr` tag) rejected: avoids churn in tag parsing, phase derivation, and guards.
2. **Apply trigger**: both an apply-intent PR comment and an `APPROVED` review on a proposal-stage draft start implementation. Phase derivation distinguishes the archive-triggering approval (`pr-ready`) from the apply-triggering approval (proposal stage).
3. **Who opens the PR**: the manager, consistent with the playbook split (manager owns gh API interactions and checkpoints; worker runs openspec commands). Alternative: the propose worker opens it as its final step — viable, but the manager already posts comments and checkpoints.
4. **PR body**: proposal summary + task checklist + "Resolves #<n>"; extends the existing worker rule that keeps the PR body in sync with `tasks.md`.
5. **Rejection path**: a maintainer closing the draft PR without merging ends the workflow for that issue — record `phase: waiting` with a closed note; never reopen, never re-delegate; the issue stays open.
6. **Migration**: no backfill tooling. Legacy in-flight issues (proposal posted, no PR) get a draft PR lazily when apply intent arrives.

## Open Questions

1. Apply trigger — comment-only, approval-only, or both? (Both recommended; most forgiving.)
2. Keep the one-time issue summary comment, or go PR-only? (Keep recommended.)
3. Issue comments during propose — process as feedback (recommended) or ignore once the PR exists?
4. Draft PR contents — OpenSpec artifacts only (recommended) or also a code skeleton?

## Consequences

- **Specs**: workflow-propose gains "Create draft PR after proposal"; its comment and feedback requirements change; workflow-apply's PR-creation requirement is removed in favor of "Implementation starts on the existing draft PR".
- **Manager prompt** (`src/manager.ts`): intent categories, playbook, PR interaction rules, phase derivation, and delegation-guard waiting states change.
- **Worker prompt** (`src/worker.ts`): unchanged in substance — the PR-body sync rules already exist.
- **Evidence gate** (`src/evidence.ts`): no schema change; a draft PR appearing is agent-side output and must never fire the gate.
- **Docs**: `docs/architecture.md` state machine updates; the `CHANGELOG.md` entry moves from Unreleased to a CalVer release.

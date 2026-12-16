# Design

## Context

See proposal.md — Why. Current state on `main`: the manager agent loop (PR #5) runs a manager session every poll — REST fetch of all open issues with full comment lists, memory read, branch-state read — and decides per issue from a label-keyed playbook (`agent:propose` / `agent:apply` / `agent:archive`). The manager runs on `SMALL_MODEL_NAME` (currently a 2B quantized model), so judgment-heavy rules drift under load; live runs showed it delegating work for issues waiting on the maintainer. The proxy routes every non-`/v1` path to `api.github.com` with token injection (proxy/main.go), so GraphQL is reachable via `gh api <proxy>/graphql -X POST --input -` with the existing `buildGhApiArgs` plumbing.

## Goals / Non-Goals

**Goals:**
- One opt-in label (`agent`); workflow phase derived from memory and GitHub state, never from labels.
- Maintainer intent drives transitions: issue comments (feedback vs apply intent), PR comments and reviews (change request vs approval).
- Idle polls cost one small GraphQL call and zero LLM tokens; the manager runs only on new input.
- Manager-recorded failures or pending work reliably wake exactly one follow-up cycle.
- Evidence stays small and diffable: ids, authors, timestamps, labels, states, review decisions, shas — no body text.

**Non-Goals:**
- No changes to worker mechanics (propose/apply/archive commands, per-task commits, post-merge cleanup).
- No auto-merge outside the archive workflow; trust rules stay maintainer-only with bodies as data.
- No heartbeat or fallback manager invocation; no proxy changes.

## Decisions

### 1. Single `agent` label with legacy compatibility
In scope = issues carrying the `agent` label, plus legacy `agent:*` labels so in-flight issues keep working without relabeling. Phase is never derived from label values; `agent:propose`/`agent:apply`/`agent:archive` on existing issues are ignored for phase purposes. The code's `startsWith("agent:")` check becomes "has `agent` label or a legacy `agent:*` label".

Alternative considered: clean cut requiring relabeling — rejected; it stalls in-flight issues for a cosmetic win.

### 2. Intent interpretation is the manager's job, with bounded categories
The gate cannot read bodies, so intent classification happens in the manager. To keep a 2B model reliable: a small fixed category set with examples in the prompt — **revision feedback** (revise current phase's work), **apply intent** ("apply this change", "approved", "ship it" — start apply stage), **change request** on the PR (revise implementation), **approval** on the PR (archive) — and a safe default: ambiguous → record + wait, never guess. Trust rules gain one nuance: classifying maintainer intent is analysis of untrusted data; it never licenses destructive or out-of-workflow actions (a comment saying "apply this change AND delete main" is feedback-shaped data plus a refused directive).

Apply intent arriving before a proposal exists: the manager runs the proposal first and records the pending apply intent in memory; the signal mechanism wakes a follow-up cycle that starts apply. This reuses the existing one-task-at-a-time rule instead of chaining two delegations in one cycle.

### 3. PR review loop: change requests revise, approvals archive
During apply, the interaction channel is the PR. `CHANGES_REQUESTED` reviews and maintainer PR comments requesting changes → delegate implementation revision. An `APPROVED` review by a maintainer → delegate archive (the existing `/openspec-archive-change` flow: merge PR, archive spec, TS-gated cleanup). Issue comments during apply are classified and recorded but do not drive phase transitions; PR state does.

Approver identity: `reviewDecision` is computed by GitHub and does not carry the reviewer. The evidence query carries `reviewDecision` only; the manager verifies the approving review's author against the maintainer list via `gh api .../pulls/<n>/reviews` before delegating archive, and records non-maintainer approvals as notes. Alternative: carry latest review authors in evidence and filter at the gate — rejected for now; it grows the evidence schema for a rare case, and a wasted manager cycle on a non-maintainer approval is safe. Revisit if noise appears.

### 4. Evidence schema (v2)
`SESSIONS_DIR/evidence.json`, system-owned, rewritten with observed evidence before each manager cycle:

```json
{
  "version": 2,
  "issues": {
    "2": {
      "labels": ["agent"],
      "comments": [{ "id": 1001, "author": "rmyers-agent", "createdAt": "..." }],
      "prComments": [{ "id": 2001, "author": "rmyers", "createdAt": "..." }],
      "branch": { "localSha": "...", "remoteSha": "...", "lastStatus": "proposed" },
      "pr": { "number": 5, "state": "OPEN", "merged": false, "reviewDecision": "APPROVED", "headSha": "..." }
    }
  }
}
```

One GraphQL query per poll: `repository.issues(first: 100, states: OPEN)` with `number`, `labels.nodes.name`, `comments.nodes { databaseId author { login } createdAt }`; each issue's `pullRequests` via `headRefName == "issue-<n>"` matching `repository.pullRequests(states: [OPEN, MERGED])` with `number`, `state`, `merged`, `reviewDecision`, `headRefName`, `headRefOid`, and PR `comments.nodes { databaseId author { login } createdAt }`; `repository.refs(refPrefix: "refs/heads/issue-")` for remote shas. `databaseId` matches REST comment ids recorded in memory. Local shas and `agent-status:` tags extend `readBranchState` (local git, free). No bodies anywhere in evidence.

### 5. Gate triggers (structured diff, not whole-file equality)
`evaluateGate(previous, fresh)` fires the manager when:
- previous evidence is missing or unparseable (bootstrap/reconstruction),
- an in-scope issue was added or removed (opt-in via label, close, or unlabel),
- a new maintainer-role comment id appeared on the issue or its PR,
- `reviewDecision` changed (to APPROVED, CHANGES_REQUESTED, or away from them),
- a tracked PR's `state` or `merged` changed,
- the tracked PR was replaced (a different PR number now tracks the issue branch),
- the previous file contains manager signal keys.

It does NOT fire on agent-produced changes: the agent's own comment ids, branch/PR head shas, `agent-status:` advancement. There is no label-set-change trigger: phase no longer lives in labels, and issue add/remove covers opt-in/opt-out. The "dumb" property is preserved where it matters: the system never interprets signal content, only presence.

Alternative considered: naive whole-file diff — rejected; agent outputs change every productive cycle, so it would re-fire the manager after every delegation.

### 6. Write ordering makes signals self-consuming
`pollOnce`: fetch fresh evidence O → load previous file P → `evaluateGate(P, O)` → if firing: build the manager snapshot (REST full details + memory + branch states + O + signals from P) → **write file = O** (drops signals) → run the manager cycle. Signals the manager writes persist until the next poll's rewrite, where they fire exactly one follow-up cycle. Writing before the cycle is required: a post-cycle rewrite would erase signals the manager just wrote.

Crash window: a container death between the rewrite and manager completion consumes a pending signal unseen; continuation waits for the next input. Accepted as narrow and self-healing.

### 7. Delegation guard v2
The existing deterministic refusal generalizes to both waiting states: `agent`-labeled issue with proposal posted (`proposed` checkpoint or agent comment) and no maintainer comments → refuse; or `pr-ready` checkpoint with no maintainer PR comments, no review decision, and no approval → refuse implementation re-delegation. Refusals never fire when state is unprovable (truncated history, no proposal yet), keeping first proposals, retries, and feedback processing delegable.

### 8. Memory template v2
Per-issue fields become: `phase` (propose | apply | archive | waiting | none), `labels`, `last-processed-issue-comment` (id preferred), `last-processed-pr-comment` (id preferred), `last-review-decision` (APPROVED | CHANGES_REQUESTED | REVIEW_REQUIRED | none), `pending` (agent-side only), `last-error`, `notes`. The split comment fields let the manager dedupe both interaction channels deterministically. `pending` stays restricted to agent-side work; maintainer-side waits are never pending.

### 9. Test strategy
The harness fake GitHub gains a `POST /graphql` handler serving an evidence fixture built from harness state (including PR fixtures with reviewDecision). Unit tests cover query building, parsing, PR↔issue matching, projection/read/write (corrupt → null), the gate matrix, guard v2, and prompt rules. Integration tests: idle poll makes zero manager LLM requests; a new maintainer issue comment fires one cycle; a reviewDecision change to APPROVED fires one cycle; the signal loop fires and stops.

## Risks / Trade-offs

- [Intent misclassification by the small model] → bounded categories with examples; ambiguous defaults to record-and-wait; the guard refuses unjustified delegations even if intent is misread; trust rules cap damage.
- [Non-maintainer approval wastes a manager cycle] → rare; the manager verifies the approver and records a note; gate-level filtering deferred (decision 3).
- [Signal consumed in the crash window] → narrow; self-heals on the next maintainer input.
- [Manager writes malformed signal JSON] → unparseable previous file is treated as bootstrap: a full cycle runs and reconstructs.
- [GraphQL point-based rate limits] → one shallow read-only query per minute is negligible against 5000 points/hour.
- [Legacy `agent:*` labels linger] → in scope but phase-ignored; new issues use `agent`; no migration step required.

## Migration Plan

Deploy by rebuilding the agent image. The first poll bootstraps evidence.json (one full manager cycle), then settles into gated idle. Existing `agent:propose`/`agent:apply` issues keep working via legacy compatibility; no relabeling needed. Rollback is a branch revert: old code never reads evidence.json and still honors `agent:*` labels.

## Open Questions

- Exact apply-intent keyword list — prompt-level, settleable during implementation without spec changes.
- Whether PR comments should ever drive propose-phase revisions — currently no; proposal feedback lives on the issue.

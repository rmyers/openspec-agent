# Design

## Context

See proposal.md — Why. Current state: `pollOnce` fetches all open issues with full comment lists over REST, reads memory and branch state, and always starts a manager session (`SMALL_MODEL_NAME`, currently a 2B quantized model). The manager agent loop (merged into main via PR #5) added the snapshot, memory.md, the delegation guard, and prompt hardening — but the manager still runs every poll, idle or not. The proxy routes every non-`/v1` path to `api.github.com` with token injection (proxy/main.go), so a GraphQL endpoint is already reachable via `gh api <proxy>/graphql -X POST --input -` with the existing `buildGhApiArgs` plumbing.

## Goals / Non-Goals

**Goals:**
- Idle polls cost one small GraphQL call and zero LLM tokens.
- The "is there anything to do?" decision is deterministic TypeScript, not model judgment.
- A manager-recorded failure or pending-work signal reliably wakes exactly one follow-up cycle.
- The evidence file is small, stable, and diffable: identifiers, authors, timestamps, labels, states, shas — no body text.

**Non-Goals:**
- No changes to manager decision rules, trust rules, or the delegation guard.
- No heartbeat/fallback manager invocation.
- No proxy changes; no new configuration knobs.
- Evidence does not replace memory.md; it is a separate, system-owned observation record.

## Decisions

### 1. GraphQL evidence query through the existing proxy
One field-selected query per poll: `repository.issues(first: 100, states: OPEN)` with `number`, `labels.nodes.name`, `comments.nodes { databaseId author { login } createdAt }` (no bodies); `repository.pullRequests(states: [OPEN, MERGED])` with `number`, `state`, `merged`, `headRefName`, `headRefOid`; `repository.refs(filterName: "issue-")` for remote branch shas. `databaseId` matches the REST comment ids already recorded in memory, so `last-processed-comment` stays comparable across both paths. PRs map to issues by `headRefName == "issue-<n>"`. Local branch shas and `agent-status:` tags extend the existing `readBranchState` (local git, no API cost).

Alternative considered: REST with per-issue comment fetches — returns full objects (no field selection), more round trips, and drags bodies into every poll. Rejected.

### 2. evidence.json: system-owned, ids and shas, separate from memory
`SESSIONS_DIR/evidence.json` (same `pi-sessions` volume as memory.md, never committed):

```json
{
  "version": 1,
  "issues": {
    "2": {
      "labels": ["agent:propose"],
      "comments": [{ "id": 1001, "author": "rmyers-agent", "createdAt": "..." }],
      "branch": { "localSha": "...", "remoteSha": "...", "lastStatus": "proposed" },
      "pr": { "number": 5, "state": "OPEN", "merged": false, "headSha": "..." }
    }
  }
}
```

Comment authors and timestamps are kept (not just ids) because the gate classifies maintainer vs agent roles at diff time and the manager compares processed comments. Body text never enters the file. Ownership is strict: the system owns `version` and `issues`; any other top-level key (e.g. `signals`) is manager-written and the system never writes it.

Alternative considered: folding evidence into memory.md — rejected; memory.md is manager-owned free text, and mixing owners makes both untrustworthy.

### 3. The gate is a structured diff, not whole-file equality
A pure `evaluateGate(previous, fresh)` fires the manager when:
- the previous evidence file is missing or unparseable (bootstrap/reconstruction),
- an agent-labeled open issue was added or removed,
- a tracked issue's label set changed,
- a new maintainer-role comment id appeared (role via maintainers list + agent login),
- a tracked PR's `state` or `merged` changed,
- the previous file contains manager signal keys (any top-level key outside the system schema).

It does NOT fire on agent-produced changes: the agent's own comment ids, local/remote branch shas, PR head shas, or `agent-status:` advancement. Those change on every productive cycle; a whole-file diff would re-fire the manager after every delegation, defeating the purpose. The "dumb" property is preserved where it matters: the system never interprets signal content, only their presence.

Alternative considered: naive whole-file deep-equality diff (the initial framing) — rejected for the re-fire reason above; it also cannot distinguish maintainer from agent comments without role data anyway.

### 4. Write ordering makes signals self-consuming
`pollOnce` order: fetch fresh evidence O → load previous file P → `evaluateGate(P, O)` → if firing: build the manager snapshot (REST full details + memory + branch states + O + signals extracted from P) → **write file = O** (drops signals) → run the manager cycle. The manager may write signals during or after the cycle; they persist in the file until the next poll's rewrite, where they appear in P and fire exactly one follow-up cycle. Writing before the cycle is required: a post-cycle rewrite would erase signals the manager just wrote, so they could never fire.

Crash window: if the container dies between the rewrite and manager completion, a pending signal is consumed unseen and continuation waits for the next maintainer input. Accepted as narrow and self-healing; the alternative (tracking "unseen" signals) adds a state machine for a rare case.

Alternative considered: writing evidence after the manager cycle — rejected; it kills the signal mechanism.

### 5. REST path stays for fired cycles
When the gate fires, the existing `fetchIssues`/snapshot path runs unchanged (the manager needs comment bodies to delegate revisions with feedback verbatim). Idle polls never touch it. A fired cycle costs one extra small GraphQL call — acceptable. Alternative: one query carrying bodies — rejected; it would drag bodies into every idle poll, contradicting "ids and shas only".

### 6. Snapshot and prompt additions
`ManagerSnapshot` gains `evidence` (fresh O) and `managerSignals` (from P). The prompt's Environment section changes "the only file you should write" to memory.md plus evidence.json signals; a new section documents the convention: on worker failure or pending agent-side work, write `signals: {"<issue>": "<reason>"}` into evidence.json so the next poll fires a follow-up cycle; memory.md remains the fine-grained record, signals are only the wake-up. The skip path logs one line with the gate's reasons (e.g. `Poll: no new inputs (1 issue) — manager skipped`).

### 7. Test strategy
The harness fake GitHub gains a `/graphql` handler serving an evidence fixture built from the same state. Unit tests cover query building, response parsing, PR↔issue matching, evidence projection/read/write (including corrupt → null), and the full gate matrix. Integration tests: idle poll produces zero manager LLM requests; a new maintainer comment fires one; a scripted manager signal fires the next `testPollOnce` with no GitHub changes and stops firing once resolved.

## Risks / Trade-offs

- [Signal consumed in the crash window between rewrite and manager completion] → narrow; self-heals on the next maintainer input; documented in the prompt's trust rules.
- [Manager writes malformed signal JSON via bash] → an unparseable previous file is treated as bootstrap: a full manager cycle runs and reconstructs. Safe default.
- [GraphQL point-based rate limits] → one shallow read-only query per minute is negligible against the 5000 points/hour budget.
- [Partial worker state after a crash with sha-only changes] → per-task commits keep the branch resume-safe; the next input fires a cycle that reconstructs from evidence and branch state.

## Migration Plan

Deploy by rebuilding the agent image; `evidence.json` is created on the first poll, which fires one full manager cycle (bootstrap) before settling into gated idle. Rollback is a branch revert: the old code never reads or writes evidence.json, so the file is inert for it.

## Open Questions

- Exact signal key naming and value shape (`signals: {"<issue>": "<reason>"}` is the working convention) — settleable during implementation without spec changes.
- Whether issue titles belong in evidence for log readability — not needed for gating; add only if the skip log wants them.

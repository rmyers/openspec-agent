# Proposal

## Why

Every poll cycle currently starts a manager LLM session regardless of whether anything changed on GitHub. Idle cycles burn tokens, produce verbose reports, and give the small manager model chances to drift (live runs showed it delegating work for issues that were waiting on the maintainer). A deterministic TypeScript layer can decide "is there anything to do?" from cheap evidence — ids and shas only — and call the manager only when there is new input.

Branch: `evidence-gated-polling`, off `main` (the manager agent loop landed in main via PR #5; this change builds on it). No GitHub issue number: this is user-driven design work.

## What Changes

- New `src/evidence.ts`: one GraphQL evidence query per poll through the existing proxy (`gh api <proxy>/graphql` — the proxy already routes `/graphql` to `api.github.com` with token injection), selecting only issue numbers, label names, comment `databaseId`/author/createdAt, PR number/state/merged/headRefName/headRefOid, and `issue-*` branch refs; plus local branch shas and `agent-status:` tags from git. No comment or issue bodies.
- New TS-owned `evidence.json` in `SESSIONS_DIR` (ids and shas only, never committed): the canonical diffable observation record. `memory.md` remains manager-owned; the files do not overlap.
- New gate in `pollOnce`: the manager session runs only when the evidence diff shows new input — new maintainer comment ids, label changes, issue added/removed, PR state/merged change, or manager-written signals — or when the evidence file is missing/corrupt. Otherwise the poll logs one line and makes zero LLM calls.
- Manager wake-up signals: on worker failure or pending agent-side work the manager writes a signal into `evidence.json`; TS rewrites the file with observed evidence before each manager cycle, so a signal is consumed by the next poll's diff and fires exactly one follow-up cycle.
- Manager snapshot includes the fresh evidence and any signals from the previous file; prompt documents the signal convention.
- Idle polls cost one small GraphQL call and zero LLM tokens.

## Out of scope

- No changes to manager decision rules, trust rules, or the delegation guard (unchanged from main).
- No proxy changes; no heartbeat or fallback manager invocation; no workflow phase or label changes.
- Branch/PR sha changes do not fire the gate (they are agent outputs); crash recovery relies on the other triggers and the next maintainer input.

## Capabilities

### New Capabilities
- `evidence-gating`: deterministic evidence collection, the evidence file format, the diff gate that decides whether a manager cycle runs, and manager wake-up signals.

### Modified Capabilities
- `issue-polling`: polling collects minimal evidence (ids/shas) instead of full issue details; full details including comment bodies are fetched only when the gate fires.

## Impact

- Code: `src/agent.ts` (pollOnce gating, evidence write ordering), new `src/evidence.ts`, `src/manager.ts` (snapshot fields, prompt: evidence contents and signal convention).
- Tests: unit tests for query building, parsing, projection, and the gate matrix; the test harness fake GitHub gains a `/graphql` endpoint; integration tests for skip, fire, and signal cycles.
- Docs: `docs/architecture.md` polling section.
- Runtime: one GraphQL call per poll (point-based rate limit, negligible at 60s intervals); `evidence.json` lives on the existing `pi-sessions` volume.
- Dependency: builds on the manager agent loop merged into main (PR #5) — snapshot, memory, delegation guard; its manager-loop requirements apply to cycles the gate fires.

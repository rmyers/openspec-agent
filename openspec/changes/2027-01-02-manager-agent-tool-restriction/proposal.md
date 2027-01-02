# Proposal

Issue: #23. Branch: `issue-23`.

## Why

The manager session currently runs with the Pi SDK's full default tooling —
including a general-purpose `bash` tool — and its system prompt hands it raw
`gh api`, `git`, and `node` recipes. That lets a small-model manager drift
outside the workflow (arbitrary shell, untagged API calls, ad-hoc git
operations) when well-defined operations would do. Meanwhile the worker is
told not to do "a bunch of things" even though it runs under the same
proxy-enforced boundary and legitimately needs to commit, push, and act on
issues and PRs directly.

## What Changes

- **Manager tool allowlist**: the manager session is created with an explicit
  tool allowlist and no general-purpose shell. Every operation the manager
  performs becomes a well-defined, documented tool:
  - `delegate_to_worker` (the issue's `call_worker`) — unchanged delegation
  - `read_file` — read repo files (tasks.md, specs, memory, evidence)
  - `write_memory` — update the memory file
  - `record_signal` — write a wake-up signal into the evidence file
  - `github` — typed GitHub operations through the proxy (comments, PR
    create/update, reactions, review reads, mark-ready), each automatically
    tagged with issue attribution
  - `record_approval` — set a change's `## Approval` section, commit, push
  - `manage_branch` — create an issue branch; delete a merged/closed issue's
    branch (post-merge cleanup)
  - `delete_session` — delete an issue's session directory (post-merge cleanup)
- **Manager prompt rewrite**: the system prompt references the tools instead
  of raw shell recipes; the trust rules and decision procedure are unchanged.
- **Worker relaxation**: worker rules keep full tooling (shell, git, gh) and
  state only the security-critical prohibitions explicitly — never touch or
  force-push `main`, never write repository files through the GitHub API —
  while explicitly permitting commit/push on the issue branch (including
  force-push of the issue's own branch) and proxy `gh` workflow calls. The
  proxy and branch protection remain the enforcement boundary.

## Out of scope

- No changes to delegation semantics, the delegation guard, evidence
  comparison, or the workflow phases.
- No new proxy endpoints or permission model — the proxy already enforces
  what the agent user may do.
- No changes to the dashboard, polling, or session persistence.

## Capabilities

### New Capabilities
- `agent-tool-policy`: the manager's restricted, well-defined tool allowlist
  and the worker's broad access with an explicit forbidden list.

### Modified Capabilities
- `manager-loop`: post-merge cleanup is executed through the manager's branch
  and session lifecycle tools rather than self-directed shell commands.

## Impact

- Code: `src/manager.ts` (tool definitions, prompt rewrite), `src/worker.ts`
  (rules relaxation), `src/agent.ts` (manager session tool allowlist).
- Tests: unit tests for the new tools and prompt builders in `src/test/`.
- Docs: `docs/architecture.md`, `CHANGELOG.md`.

## Approval

- status: proposed

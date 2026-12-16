# Proposal

Branch: `draft-pr-first`. No GitHub issue number — maintainer-driven design discussion.

## Why

The propose phase ends with a comment on the issue while the OpenSpec change artifacts (proposal, design, tasks, spec deltas) sit on a pushed branch nobody reviews as a diff. Proposal feedback happens in a channel with no review machinery, and the first pull request only appears after the maintainer comments "apply this change" — splitting the conversation across two surfaces and leaving the PR-driven feedback machinery (conversation comments, inline reviews, `reviewDecision`) idle during propose.

## What Changes

- At the end of the propose phase, the agent opens a **draft PR** from `issue-<n>` carrying the OpenSpec change artifacts; the issue receives one summary comment linking to the PR.
- Proposal feedback happens on the PR: conversation comments, inline review comments, and `CHANGES_REQUESTED` reviews delegate proposal revision; revised artifacts push to the same branch and update the same PR.
- Apply is triggered from the PR: a maintainer apply-intent comment or an `APPROVED` review on the draft PR starts the apply stage; implementation continues on the same branch and PR — no second PR is ever created.
- Workflow state is derived from **PR state** — draft vs ready, review decision, CI check status, merged flag — plus `tasks.md` checkboxes and manager memory. The `agent-status:` checkpoint commits are removed; the PR is the state record.
- The repository requires review after changes: every push clears the approval that authorized the previous transition, so approvals are consumed by the stage they trigger. An `APPROVED` review on a proposal-stage draft is apply intent; an `APPROVED` review after the PR is marked ready for review triggers sync & archive.
- When apply tasks complete, the manager marks the PR **ready for review**; CI runs and the agent addresses failures. After sync & archive commits land, the human re-approves and merges whenever they like — or requests last-minute changes; the agent never merges.
- Proposal approval is recorded in the change's own `proposal.md`: an `## Approval` section (required by the repo's OpenSpec config rules) starts at `status: proposed`; when a maintainer approves the draft PR, the agent updates it to `status: accepted` with `accepted-by: <login>` and the approval date, and commits it to the branch.
- A maintainer who closes the draft PR without merging ends the workflow for that issue: record and wait; the agent never reopens or re-delegates.
- Every commit the agent creates — proposal artifacts and implementation — is **SSH-signed**. The private signing key lives only in the proxy container, delivered as a Docker Compose secret; the agent container gets a small `git-sign-proxy` client that git invokes as its signing program (`gpg.format=ssh`). The client forwards `{namespace, payload}` over a Unix socket to the Go proxy, which holds the key, signs, and returns the armored signature. Signing is fail-closed: if the proxy is unreachable or errors, the commit is not created.
- Both containers run as **non-root**: the proxy image declares a non-root user, the proxy refuses to start as root or with a group/world-readable signing key, and the agent entrypoint refuses root — so trickery inside a container cannot read secrets directly.

## Capabilities

### New Capabilities

- `signed-commits`: SSH commit signing delegated to the proxy — key isolation (private key never leaves the proxy container), the `git-sign-proxy` client and its length-prefixed Unix-socket wire protocol, armored-signature output, and fail-closed behavior.

### Modified Capabilities

- `workflow-propose`: the proposal comment becomes a summary + PR link; a new requirement opens the draft PR after the proposal is committed and pushed (no checkpoint commit); feedback monitoring covers PR comments, inline reviews, and reviews during propose.
- `workflow-apply`: the draft PR already exists when apply starts; apply intent is recognized on the PR (comment or approval) instead of only on the issue; a legacy in-flight issue with no PR gets one opened before implementation; new requirements mark the PR ready for review when tasks complete and address CI failures on the ready PR.
- `state-tracking`: the `agent-status:` checkpoint requirements are removed; workflow state is derived from PR state, `tasks.md`, and memory.
- `manager-loop`: delegation guards key off PR state instead of branch checkpoints; intent classification gains approval-at-ready-stage → sync & archive and CI-failure handling; the no-merge rule becomes absolute.
- `evidence-gating`: evidence adds PR draft state and CI check status and drops `agent-status:` tag reads; check-status changes fire the gate.
- `workflow-archive`: archive becomes sync + archive commits on the branch — no merge; the human re-approves and merges.
- `agent-memory`: reconstruction after memory loss reads PR state and `tasks.md` instead of branch tags.
- `deployment`: containers must run as non-root and refuse to start with overly permissive permissions (root user, loose key-file permissions); the signing socket is not world-writable.

## Impact

- Code: `src/manager.ts` (phase derivation from PR state, playbook, approval lifecycle, ready-marking, delegation guards), `src/evidence.ts` (PR draft state + CI check status; drop `agent-status:` tag reads), `src/worker.ts` (drop the applied-task checkpoint rule).
- Code (signing): `proxy/` (Unix-socket signing endpoint, key loading, SSH signing), new `cmd/git-sign-proxy` client in the same Go module, `Dockerfile` (golang builder stage installing the client into the agent image), `docker-entrypoint.sh` (git signing config), `docker-compose.yml` (compose secrets + shared socket volume), `.gitignore` (`secrets/`).
- Tests: manager prompt/guard tests, evidence-gate tests, harness fixtures; Go tests for the signing endpoint framing and client round-trip.
- Repo configuration: enable require-review-after-changes (approvals dismissed on push) in the target repository's branch protection — a prerequisite for the approval lifecycle.
- Docs: `docs/architecture.md` workflow state machine, state tracking, resume safety, evidence gate, and signing flow; `CHANGELOG.md` entry moves from Unreleased to a CalVer release.

## Out of Scope

- Slash-command intents on the PR — natural-language classification stays.
- GitHub App / checks-based flow, auto-merge (the require-review-after-changes branch-protection setting is a documented prerequisite, not automated).
- Merge automation — the human merges after re-approval; the agent never merges.
- Backfill tooling for issues already in the propose phase (they complete under the current flow or get a PR on first feedback).
- Key rotation, multiple signing keys, or GPG (`gpg.format=pgp`) signing — one static SSH key per deployment.
- ssh-agent sidecar or SSH agent forwarding — the explicit Unix-socket signing protocol replaces them.

## Approval

- status: proposed

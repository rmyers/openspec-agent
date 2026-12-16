# Proposal

Branch: `draft-pr-first`. No GitHub issue number — maintainer-driven design discussion.

## Why

The propose phase ends with a comment on the issue while the OpenSpec change artifacts (proposal, design, tasks, spec deltas) sit on a pushed branch nobody reviews as a diff. Proposal feedback happens in a channel with no review machinery, and the first pull request only appears after the maintainer comments "apply this change" — splitting the conversation across two surfaces and leaving the PR-driven feedback machinery (conversation comments, inline reviews, `reviewDecision`) idle during propose.

## What Changes

- At the end of the propose phase, the agent opens a **draft PR** from `issue-<n>` carrying the OpenSpec change artifacts; the issue receives one summary comment linking to the PR.
- Proposal feedback happens on the PR: conversation comments, inline review comments, and `CHANGES_REQUESTED` reviews delegate proposal revision; revised artifacts push to the same branch and update the same PR.
- Apply is triggered from the PR: a maintainer apply-intent comment or an `APPROVED` review on the draft PR starts the apply stage; implementation continues on the same branch and PR — no second PR is ever created.
- An `APPROVED` review on a proposal-stage draft is apply intent; an `APPROVED` review after `pr-ready` remains archive intent (phase distinguishes them).
- A maintainer who closes the draft PR without merging ends the workflow for that issue: record and wait; the agent never reopens or re-delegates.
- Every commit the agent creates — proposal artifacts, `agent-status:` checkpoints, implementation — is **SSH-signed**. The private signing key lives only in the proxy container, delivered as a Docker Compose secret; the agent container gets a small `git-sign-proxy` client that git invokes as its signing program (`gpg.format=ssh`). The client forwards `{namespace, payload}` over a Unix socket to the Go proxy, which holds the key, signs, and returns the armored signature. Signing is fail-closed: if the proxy is unreachable or errors, the commit is not created.

## Capabilities

### New Capabilities

- `signed-commits`: SSH commit signing delegated to the proxy — key isolation (private key never leaves the proxy container), the `git-sign-proxy` client and its length-prefixed Unix-socket wire protocol, armored-signature output, and fail-closed behavior.

### Modified Capabilities

- `workflow-propose`: the proposal comment becomes a summary + PR link; a new requirement opens the draft PR after the proposal is committed and pushed; feedback monitoring covers PR comments, inline reviews, and reviews during propose.
- `workflow-apply`: the draft PR already exists when apply starts; apply intent is recognized on the PR (comment or approval) instead of only on the issue; a legacy in-flight issue with no PR gets one opened before implementation.

## Impact

- Code: `src/manager.ts` (intent categories, workflow playbook, PR interaction rules, phase derivation, delegation-guard waiting states), `src/evidence.ts` (verify a draft PR appearing is agent-side output and never fires the gate).
- Code (signing): `proxy/` (Unix-socket signing endpoint, key loading, SSH signing), new `cmd/git-sign-proxy` client in the same Go module, `Dockerfile` (golang builder stage installing the client into the agent image), `docker-entrypoint.sh` (git signing config), `docker-compose.yml` (compose secrets + shared socket volume), `.gitignore` (`secrets/`).
- Tests: manager prompt/guard tests, evidence-gate tests, harness fixtures; Go tests for the signing endpoint framing and client round-trip.
- Docs: `docs/architecture.md` workflow state machine and signing flow; `CHANGELOG.md` entry moves from Unreleased to a CalVer release.

## Out of Scope

- Slash-command intents on the PR — natural-language classification stays.
- GitHub App / checks-based flow, auto-merge, branch-protection changes.
- Archive-phase behavior (approval → merge + archive is unchanged).
- Backfill tooling for issues already in the propose phase (they complete under the current flow or get a PR on first feedback).
- Key rotation, multiple signing keys, or GPG (`gpg.format=pgp`) signing — one static SSH key per deployment.
- ssh-agent sidecar or SSH agent forwarding — the explicit Unix-socket signing protocol replaces them.

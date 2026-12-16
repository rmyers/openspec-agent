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
- Idempotence and resume safety keep holding (memory.md + PR state + `tasks.md` checkboxes).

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

1. **No checkpoint commits**: worker commits artifacts + pushes → manager opens the draft PR → manager posts the issue summary comment (links to the PR). Workflow state is read from PR state (draft/ready, review decision, CI status), `tasks.md` checkboxes, and memory — the `agent-status:` tags are removed entirely (see the PR-state addendum). Alternative (keeping tags alongside PR state) rejected: two sources of truth drift, and the checkpoint commits are diff noise.
2. **Apply trigger**: both an apply-intent PR comment and an `APPROVED` review on a proposal-stage draft start implementation. Phase derivation distinguishes the archive-triggering approval (PR marked ready for review) from the apply-triggering approval (proposal-stage draft).
3. **Who opens the PR**: the manager, consistent with the playbook split (manager owns gh API interactions; worker runs openspec commands). Alternative: the propose worker opens it as its final step — viable, but the manager already posts comments and owns PR transitions.
4. **PR body**: proposal summary + task checklist + "Resolves #<n>"; extends the existing worker rule that keeps the PR body in sync with `tasks.md`.
5. **Rejection path**: a maintainer closing the draft PR without merging ends the workflow for that issue — record `phase: waiting` with a closed note; never reopen, never re-delegate; the issue stays open.
6. **Migration**: no backfill tooling. Legacy in-flight issues (proposal posted, no PR) get a draft PR lazily when apply intent arrives.

## Open Questions

1. Apply trigger — comment-only, approval-only, or both? (Both recommended; most forgiving.)
2. Keep the one-time issue summary comment, or go PR-only? (Keep recommended.)
3. Issue comments during propose — process as feedback (recommended) or ignore once the PR exists?
4. Draft PR contents — OpenSpec artifacts only (recommended) or also a code skeleton?

## Consequences

- **Specs**: workflow-propose gains "Create draft PR after proposal"; its comment and feedback requirements change; workflow-apply's PR-creation requirement is removed in favor of "Implementation starts on the existing draft PR". state-tracking, manager-loop, evidence-gating, workflow-archive, and agent-memory gain deltas — see the PR-state addendum.
- **Manager prompt** (`src/manager.ts`): intent categories, playbook, PR interaction rules, phase derivation, and delegation-guard waiting states change.
- **Worker prompt** (`src/worker.ts`): unchanged in substance — the PR-body sync rules already exist.
- **Evidence gate** (`src/evidence.ts`): no schema change; a draft PR appearing is agent-side output and must never fire the gate.
- **Docs**: `docs/architecture.md` state machine updates; the `CHANGELOG.md` entry moves from Unreleased to a CalVer release.
- **Signing**: new `signed-commits` capability — see the addendum below; the proxy gains a Unix-socket signing endpoint and the agent image gains a `git-sign-proxy` client.

## Addendum: PR-state phases and approval lifecycle

### Context

Phase derivation reads `agent-status:` checkpoint commits from the branch. Those tags duplicate information GitHub already tracks authoritatively — PR draft/ready state, review decision, CI check status — and the checkpoint commits are diff noise on every branch. The target repository can be configured to require review after changes, so every push clears the approval that authorized the previous transition; approvals become single-use per stage, which gives the workflow clean trigger semantics.

### Decision

Derive workflow state from PR state; remove `agent-status:` checkpoint commits entirely.

**Prerequisite — repository setting**: enable require-review-after-changes in the target repo's branch protection (new commits dismiss approvals). Each approval is consumed by the transition it authorizes.

**Phase derivation** (per issue branch):

| State | Source of truth |
| --- | --- |
| No PR | Propose phase, pre-PR (artifacts committed) |
| Draft PR, no unprocessed maintainer input | Waiting for apply intent |
| Draft PR + unprocessed `APPROVED` (or apply-intent comment) | Apply starting on the same branch/PR |
| Draft PR + all `tasks.md` checked | Manager marks PR ready for review |
| Ready PR + failing checks or change request/comments | Apply loop — address on the same PR |
| Ready PR + unprocessed `APPROVED` | Sync & archive — artifacts committed to the branch |
| Archive commits pushed (approval cleared) | Waiting for human merge |

**Rules**:

1. **No checkpoint commits**: workers commit artifacts and tasks as usual; the manager opens the draft PR, marks ready (`gh pr ready`), and delegates sync & archive via `gh`. No `agent-status:` commits anywhere.
2. **Apply completion**: the worker checks each `tasks.md` box and pushes; the manager verifies all boxes are checked and marks the PR ready — this triggers CI.
3. **CI failure loop**: failing checks on a ready PR are feedback; the manager delegates fixes to the same branch/PR. Pushes clear any approval; CI re-runs.
4. **Archive trigger**: an unprocessed `APPROVED` review on a ready PR delegates sync & archive (openspec sync + archive); the artifacts commit to the branch and the push clears the approval.
5. **Human merge**: after archive, the human re-approves and merges whenever they like, or requests last-minute changes (the agent addresses them on the same PR). The agent never merges.
6. **Resume safety**: memory.md (fine-grained) + PR state + `tasks.md` checkboxes replace branch tags; reconstruction after memory loss reads PR state, `tasks.md`, and comment history.
7. **Guards**: waiting states become PR-state-provable — a draft PR with proposal artifacts and no unprocessed maintainer input; a ready PR with green CI and no PR interaction. A ready PR with failing CI is delegable, not a waiting state.
8. **Evidence**: the gate adds PR draft flag and CI check status, drops tag reads; check-status changes fire the cycle, while agent-produced transitions (draft→ready, approval dismissal from its own push) never do.
9. **Approval record**: when a proposal-stage approval starts apply, the manager updates the change's `proposal.md` — `## Approval` section: `status: accepted`, `accepted-by: <login>`, `date: YYYY-MM-DD` — and commits it to the branch, so the artifact carries the audit trail inside the PR diff. The repo's OpenSpec config (`openspec/config.yaml`, `rules.proposal`) requires the section on every proposal, starting at `status: proposed`.

### Consequences (addendum)

- **state-tracking**: the `agent-status:` requirements are removed; PR-state derivation and resume requirements replace them.
- **manager-loop**: guards key off PR state; intent classification gains approval-at-ready → sync & archive and CI-failure handling; the no-merge rule becomes absolute.
- **evidence-gating**: evidence adds `isDraft` + check status; the gate fires on check-status changes.
- **workflow-archive**: archive = sync + archive commits on the branch; no merge; human merges after re-approval.
- **agent-memory**: reconstruction sources updated.
- **Config**: `openspec/config.yaml` gains a `rules.proposal` entry requiring the `## Approval` section on every proposal.
- **Docs**: `docs/architecture.md` state machine, state-tracking, resume-safety, and evidence-gate sections rewritten.

## Addendum: SSH-signed commits via the proxy

### Context

Every commit the agent creates (proposal artifacts, implementation) is currently unsigned. The `deployment` spec already forbids SSH keys and credentials in the agent container, so the signing key cannot live there; the existing isolation pattern (proxy injects credentials, agent never sees them) extends naturally to signing.

### Options

- **A — SSH key in the agent container** (`user.signingKey` + `ssh-keygen` locally): rejected. Violates "Agent container has no direct credential access"; any worker session or SDK tool could read the key.
- **B — Proxy-held key, Unix-socket signing service (chosen)**: the proxy loads the private key from a compose secret at startup and serves a Unix socket on a volume shared with the agent container; a `git-sign-proxy` client in the agent image is git's signing program. The key never crosses the container boundary; the signing API is explicit and testable.
- **C — ssh-agent sidecar container with a forwarded socket**: works, but adds a third service and agent-forwarding plumbing for no gain over B.
- **Key delivery — compose secret vs. volume mount**: compose secrets (`secrets:` with `file:`) chosen; they mount read-only at `/run/secrets/<name>`, attach to exactly one service, and keep the key file out of the image and the repo (`secrets/` is gitignored). A read-only volume mount was the fallback if secrets prove awkward for the deployment target.

### Decision

Option B, with compose secrets for key delivery.

1. **Git side**: `docker-entrypoint.sh` configures `gpg.format=ssh`, `gpg.ssh.program=/usr/local/bin/git-sign-proxy`, and `user.signingKey` pointing at the mounted public key. Git then invokes `git-sign-proxy -Y sign -f <key.pub> -n git`, writes the bytes to sign (the commit object contents) to stdin, and reads the armored signature from stdout.
2. **Client** (`git-sign-proxy`, new `cmd/git-sign-proxy` in the proxy Go module): parses the gpg-style arguments, reads stdin, connects to the Unix socket (env `SIGN_SOCK`, default `/run/sign-sock/sign.sock`), and speaks the wire protocol below. Status 0 → write the armored signature to stdout; status 1 → write the error message to stderr and exit non-zero. Fail-closed: an unsigned commit never lands. The client does not need to read the public key file — the proxy signs with the key it holds.
3. **Wire protocol** (length-prefixed, big-endian):
   - Request: `[u32 nsLen][ns][u32 payloadLen][payload]`
   - Response: `[u8 status][u32 bodyLen][body]` — status 0 = armored signature, 1 = error message
4. **Proxy signing endpoint**: a goroutine beside the HTTP server listens on the socket. It loads the OpenSSH private key (ed25519 recommended) from `SIGNING_KEY_PATH` (default `/run/secrets/git_signing_key`, a compose secret) at startup and fails fast if absent. For each request it signs `ssh_string(ns) || ssh_string(payload)` with `golang.org/x/crypto/ssh` and returns the armored `-----BEGIN SSH SIGNATURE-----` blob (base64 of the marshaled SSH signature struct) — the format git embeds in commits and `ssh-keygen -Y verify` accepts. It unlinks a stale socket on startup and creates the socket mode 0660 owned by uid 1001 — the proxy and agent share that non-root uid, so only the agent can connect and nothing is world-writable. At startup the proxy also refuses to run as root (euid 0) or with a group/world-readable key file (expected: mode 0400, owned by uid 1001), exiting with a clear error before loading credentials.
5. **Compose wiring**: top-level `secrets:` — `git_signing_key` (file `./secrets/git_signing_key`, attached to the proxy only) and `git_signing_key.pub` (attached to the agent, read-only, for `user.signingKey`). A named volume `sign-sock` is mounted at `/run/sign-sock` in both containers. Both images declare a non-root `USER` (uid 1001): the proxy Dockerfile gains one, and `/run/sign-sock` is created in both images owned by uid 1001 so a fresh named volume inherits that ownership (Docker copies the image's mount-point ownership). The agent entrypoint refuses to start as root.
6. **Client build**: the agent `Dockerfile` gains a `golang:1.24-alpine` builder stage that compiles `cmd/git-sign-proxy` from `proxy/` (the build context is the repo root) and copies the static binary to `/usr/local/bin`.

### Consequences (addendum)

- New capability `signed-commits` with a spec delta in this change; `proxy-auth` is unchanged — its isolation requirements already cover key placement; `deployment` gains a delta for non-root execution and startup permission guards.
- `docs/architecture.md` gains the signing flow (git → client → Unix socket → proxy → key); README/`.env.example` document creating `secrets/git_signing_key{,.pub}`.
- The CHANGELOG entry for this change covers both the PR-first workflow and signed commits.

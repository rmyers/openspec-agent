# Tasks

## 1. PR-state phase derivation — remove agent-status checkpoints

- [x] `src/manager.ts`: derive the workflow phase from PR state (`isDraft`, `reviewDecision`, CI check status, merged) + `tasks.md` checkboxes + memory; remove all `agent-status:` checkpoint-commit instructions from the playbook and prompt; add the ready-marking step (`gh pr ready` when all tasks are checked) and sync & archive delegation on approval at the ready stage
- [x] `src/worker.ts`: drop the `agent-status: applied-task-<N>` commit rule (keep the tasks.md checkbox and PR-body sync rules)
- [x] Update `src/test/manager.test.ts` and `src/test/worker.test.ts` prompt/guard assertions

## 2. Draft PR creation and issue summary comment

- [x] Playbook step: after the proposal artifacts are committed and pushed, open the draft PR via `gh api` (title references the issue; body = proposal summary + task checklist + "Resolves #<n>"); no checkpoint commit — the open PR is the state record
- [x] Issue comment becomes summary + PR link + "feedback belongs on the PR" reminder
- [x] Update tests

## 3. Approval lifecycle — apply, ready, archive

- [x] Unprocessed `APPROVED` review on a proposal-stage draft (or apply-intent comment) → delegate apply on the existing branch/PR; implementation pushes clear the approval (repo requires review after changes)
- [x] All `tasks.md` boxes checked → manager marks the PR ready for review; CI runs
- [x] Failing checks on a ready PR → delegate fixes to the same branch/PR; comments/`CHANGES_REQUESTED` → delegate revisions
- [x] On proposal-stage approval: update the change's `proposal.md` `## Approval` section (`status: accepted`, `accepted-by: <login>`, `date: YYYY-MM-DD`) and commit to the branch
- [x] Unprocessed `APPROVED` on a ready PR → delegate sync & archive (openspec sync + archive); artifacts commit to the branch; never merge
- [x] After the archive push: wait — the human re-approves and merges, or requests last-minute changes (agent addresses on the same PR)
- [x] Distinguish approval at proposal stage (→ apply) vs ready stage (→ sync & archive)
- [x] Update `src/test/manager.test.ts`

## 4. Evidence gate — PR-state fields and CI status

- [x] `src/evidence.ts`: add PR `isDraft` and CI check status (statusCheckRollup on the head commit); drop `agent-status:` tag reads
- [x] Gate fires on check-status changes; agent-produced transitions (draft→ready, approval dismissal from the agent's own push) never fire
- [x] Extend `src/test/evidence-gating.test.ts` and harness fixtures

## 5. Rejection path

- [x] PR closed without merge → record + wait; never reopen or re-delegate (manager prompt, guard, tests)

## 6. SSH-signed commits via the proxy's agent socket

- [x] Proxy: ssh-agent protocol signing endpoint — an `agent.Agent` implementation over the loaded OpenSSH private key (single fixed identity; `Add`/`Remove`/`Lock` refused), served with `agent.ServeAgent` on a Unix socket beside the HTTP server; unlink a stale socket on startup and create it mode 0660 owned by uid 1001; load the key from `SIGNING_KEY_PATH` (default `/run/secrets/git_signing_key`) and fail fast if absent; audit-log each sign request (key type, size, best-effort SSHSIG namespace)
- [x] Proxy: Go tests — List/Sign round-trip through an agent client, unknown-key refusal, key-file permission guards (0400 accepted; group/world-readable refused), socket mode, and an ssh-keygen cross-check (stock `ssh-keygen -Y sign` via `SSH_AUTH_SOCK`, then `ssh-keygen -Y verify`; skipped without ssh-keygen)
- [x] Agent image: add `openssh-client` (stock `ssh-keygen` is git's signing program — no custom client, no builder stage); create `/run/sign-sock` owned by nodejs so a fresh named volume inherits ownership
- [x] Entrypoint: refuse root; configure `gpg.format ssh`, `gpg.ssh.program ssh-keygen`, `user.signingKey` from the mounted public key, and `gpg.ssh.allowedSignersFile` derived from it (for `git verify-commit`); warn when `SSH_AUTH_SOCK` or the public key is missing (signing fails closed)
- [x] Compose: top-level `secrets:` — `git_signing_key` (file `./secrets/git_signing_key`, proxy only) and `git_signing_key.pub` (agent, read-only); named volume `sign-sock` mounted at `/run/sign-sock` in both services; agent env `SSH_AUTH_SOCK=/run/sign-sock/agent.sock`; proxy env `SIGNING_KEY_PATH` + `AGENT_SOCKET_PATH`; `secrets/` in `.gitignore`; document key generation (mode 0400, owned by uid 1001) in README/`.env.example`
- [x] Hardening: `USER 1001:1001` in `proxy/Dockerfile`; proxy startup guard refuses root (euid 0) and group/world-readable key files; agent entrypoint refuses root; both images create `/run/sign-sock` owned by uid 1001 so the named volume inherits ownership

## 7. Repository configuration prerequisite

- [ ] Enable require-review-after-changes (approvals dismissed on push) in the target repository's branch protection; document the setting in README/docs

## 8. Docs and changelog

- [ ] Update `docs/architecture.md`: workflow state machine diagram, waiting-state paragraph, state-tracking section (#2), resume safety, evidence-gate fields, the signing flow, and container hardening (non-root users, startup permission guards)
- [ ] On release: move the draft-pr-first entry in `CHANGELOG.md` from Unreleased to a new CalVer version; bump `package.json`

## 9. Verify

- [x] `cd proxy && go vet ./... && go test ./...`
- [x] `npm run lint && npm run typecheck && npm test`

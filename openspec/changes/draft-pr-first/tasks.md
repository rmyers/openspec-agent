# Tasks

## 1. PR-state phase derivation — remove agent-status checkpoints

- [ ] `src/manager.ts`: derive the workflow phase from PR state (`isDraft`, `reviewDecision`, CI check status, merged) + `tasks.md` checkboxes + memory; remove all `agent-status:` checkpoint-commit instructions from the playbook and prompt; add the ready-marking step (`gh pr ready` when all tasks are checked) and sync & archive delegation on approval at the ready stage
- [ ] `src/worker.ts`: drop the `agent-status: applied-task-<N>` commit rule (keep the tasks.md checkbox and PR-body sync rules)
- [ ] Update `src/test/manager.test.ts` and `src/test/worker.test.ts` prompt/guard assertions

## 2. Draft PR creation and issue summary comment

- [ ] Playbook step: after the proposal artifacts are committed and pushed, open the draft PR via `gh api` (title references the issue; body = proposal summary + task checklist + "Resolves #<n>"); no checkpoint commit — the open PR is the state record
- [ ] Issue comment becomes summary + PR link + "feedback belongs on the PR" reminder
- [ ] Update tests

## 3. Approval lifecycle — apply, ready, archive

- [ ] Unprocessed `APPROVED` review on a proposal-stage draft (or apply-intent comment) → delegate apply on the existing branch/PR; implementation pushes clear the approval (repo requires review after changes)
- [ ] All `tasks.md` boxes checked → manager marks the PR ready for review; CI runs
- [ ] Failing checks on a ready PR → delegate fixes to the same branch/PR; comments/`CHANGES_REQUESTED` → delegate revisions
- [ ] On proposal-stage approval: update the change's `proposal.md` `## Approval` section (`status: accepted`, `accepted-by: <login>`, `date: YYYY-MM-DD`) and commit to the branch
- [ ] Unprocessed `APPROVED` on a ready PR → delegate sync & archive (openspec sync + archive); artifacts commit to the branch; never merge
- [ ] After the archive push: wait — the human re-approves and merges, or requests last-minute changes (agent addresses on the same PR)
- [ ] Distinguish approval at proposal stage (→ apply) vs ready stage (→ sync & archive)
- [ ] Update `src/test/manager.test.ts`

## 4. Evidence gate — PR-state fields and CI status

- [ ] `src/evidence.ts`: add PR `isDraft` and CI check status (statusCheckRollup on the head commit); drop `agent-status:` tag reads
- [ ] Gate fires on check-status changes; agent-produced transitions (draft→ready, approval dismissal from the agent's own push) never fire
- [ ] Extend `src/test/evidence-gating.test.ts` and harness fixtures

## 5. Rejection path

- [ ] PR closed without merge → record + wait; never reopen or re-delegate (manager prompt, guard, tests)

## 6. SSH-signed commits via the signing proxy

- [ ] Proxy: add a Unix-socket signing endpoint (goroutine beside the HTTP server) speaking the wire protocol — request `[u32 nsLen][ns][u32 payloadLen][payload]`, response `[u8 status][u32 bodyLen][body]` with status 0 = armored signature, 1 = error message; load the OpenSSH private key from `SIGNING_KEY_PATH` (default `/run/secrets/git_signing_key`) and fail fast if absent; sign `ssh_string(ns) || ssh_string(payload)` with `golang.org/x/crypto/ssh`; unlink a stale socket on startup and create it mode 0660 owned by uid 1001
- [ ] Proxy: Go tests for framing and a signing round-trip (verify the armored output with `ssh-keygen -Y verify -n git` against the public key)
- [ ] Client: add `cmd/git-sign-proxy` to the proxy Go module — parse `-Y sign -f <key.pub> -n <namespace>`, read stdin, forward `{namespace, payload}` to `SIGN_SOCK` (default `/run/sign-sock/sign.sock`), write the armored signature to stdout on status 0 or the error to stderr with a non-zero exit on status 1; unit-test the framing
- [ ] Agent image: add a `golang:1.24-alpine` builder stage to `Dockerfile` that compiles `cmd/git-sign-proxy` from `proxy/` into `/usr/local/bin`
- [ ] Entrypoint: configure `git config --global gpg.format ssh`, `gpg.ssh.program /usr/local/bin/git-sign-proxy`, and `user.signingKey /run/secrets/git_signing_key.pub`; update the header comment (still no private key in this container)
- [ ] Compose: top-level `secrets:` — `git_signing_key` (file `./secrets/git_signing_key`, proxy only) and `git_signing_key.pub` (agent, read-only); named volume `sign-sock` mounted at `/run/sign-sock` in both services; add `secrets/` to `.gitignore`; document key generation (mode 0400, owned by uid 1001) in README/`.env.example`
- [ ] Hardening: add `USER 1001:1001` to `proxy/Dockerfile`; proxy startup guard refuses root (euid 0) and group/world-readable key files; agent entrypoint refuses root; create `/run/sign-sock` owned by uid 1001 in both images so the named volume inherits ownership

## 7. Repository configuration prerequisite

- [ ] Enable require-review-after-changes (approvals dismissed on push) in the target repository's branch protection; document the setting in README/docs

## 8. Docs and changelog

- [ ] Update `docs/architecture.md`: workflow state machine diagram, waiting-state paragraph, state-tracking section (#2), resume safety, evidence-gate fields, the signing flow, and container hardening (non-root users, startup permission guards)
- [ ] On release: move the draft-pr-first entry in `CHANGELOG.md` from Unreleased to a new CalVer version; bump `package.json`

## 9. Verify

- [ ] `cd proxy && go vet ./... && go test ./...`
- [ ] `npm run lint && npm run typecheck && npm test`

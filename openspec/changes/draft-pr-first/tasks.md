# Tasks

## 1. Manager prompt — propose-phase PR workflow

- [ ] Update `buildManagerSystemPrompt` in `src/manager.ts`: intent categories (apply intent on PR comment/approval; PR revision feedback during propose), playbook (propose ends with draft PR + summary comment; apply starts on the existing PR), PR interaction rules, phase derivation (`pr-created` during propose = awaiting apply intent)
- [ ] Extend the delegation guard: proposal posted + draft PR open + no unprocessed maintainer input → refuse
- [ ] Update `src/test/manager.test.ts` prompt and guard assertions

## 2. Draft PR creation and issue summary comment

- [ ] Playbook step: after `agent-status: proposed`, open the draft PR via `gh api` (title references the issue; body = proposal summary + task checklist + "Resolves #<n>"), checkpoint `agent-status: pr-created`, push
- [ ] Issue comment becomes summary + PR link + "feedback belongs on the PR" reminder
- [ ] Update tests

## 3. Apply stage on the existing PR

- [ ] Playbook: apply intent (PR comment or `APPROVED` review at proposal stage) → run `/openspec-apply-change` on the existing branch/PR; open a PR only if missing (legacy issues); never open a second PR
- [ ] Distinguish `APPROVED` at proposal stage (→ apply) vs `pr-ready` (→ archive)
- [ ] Update `src/test/manager.test.ts`

## 4. Evidence gate — draft PR is agent output

- [ ] Verify `src/evidence.ts`: a draft PR appearing for a tracked branch never fires the gate; PR-replacement logic stays sound
- [ ] Add/extend `src/test/evidence-gating.test.ts` and harness fixtures

## 5. Rejection path

- [ ] PR closed without merge → record + wait; never reopen or re-delegate (manager prompt, guard, tests)

## 6. SSH-signed commits via the signing proxy

- [ ] Proxy: add a Unix-socket signing endpoint (goroutine beside the HTTP server) speaking the wire protocol — request `[u32 nsLen][ns][u32 payloadLen][payload]`, response `[u8 status][u32 bodyLen][body]` with status 0 = armored signature, 1 = error message; load the OpenSSH private key from `SIGNING_KEY_PATH` (default `/run/secrets/git_signing_key`) and fail fast if absent; sign `ssh_string(ns) || ssh_string(payload)` with `golang.org/x/crypto/ssh`; unlink a stale socket on startup and create it mode 0666
- [ ] Proxy: Go tests for framing and a signing round-trip (verify the armored output with `ssh-keygen -Y verify -n git` against the public key)
- [ ] Client: add `cmd/git-sign-proxy` to the proxy Go module — parse `-Y sign -f <key.pub> -n <namespace>`, read stdin, forward `{namespace, payload}` to `SIGN_SOCK` (default `/run/sign-sock/sign.sock`), write the armored signature to stdout on status 0 or the error to stderr with a non-zero exit on status 1; unit-test the framing
- [ ] Agent image: add a `golang:1.24-alpine` builder stage to `Dockerfile` that compiles `cmd/git-sign-proxy` from `proxy/` into `/usr/local/bin`
- [ ] Entrypoint: configure `git config --global gpg.format ssh`, `gpg.ssh.program /usr/local/bin/git-sign-proxy`, and `user.signingKey /run/secrets/git_signing_key.pub`; update the header comment (still no private key in this container)
- [ ] Compose: top-level `secrets:` — `git_signing_key` (file `./secrets/git_signing_key`, proxy only) and `git_signing_key.pub` (agent, read-only); named volume `sign-sock` mounted at `/run/sign-sock` in both services; add `secrets/` to `.gitignore`; document key generation in README/`.env.example`

## 7. Docs and changelog

- [ ] Update `docs/architecture.md` workflow state machine diagram, waiting-state paragraph, and the signing flow (git → `git-sign-proxy` → Unix socket → proxy → key)
- [ ] On release: move the draft-pr-first entry in `CHANGELOG.md` from Unreleased to a new CalVer version; bump `package.json`

## 8. Verify

- [ ] `cd proxy && go vet ./... && go test ./...`
- [ ] `npm run lint && npm run typecheck && npm test`

# Tasks

## 1. Expand the accepted webhook event scope

- [ ] 1.1 Extend `RELEVANT_EVENTS` in `src/webhook.ts` to
  `["issues", "issue_comment", "pull_request", "pull_request_review",
  "pull_request_review_comment"]`; keep the repository scope check; update
  the scope-gate unit tests (each new event accepted on the configured
  repo, other event types and repos still ignored)

## 2. Extract issue/PR numbers from PR payloads

- [ ] 2.1 Extend `extractIssueNumber` in `src/webhook.ts` to read
  `issue.number` first and fall back to `pull_request.number` (GitHub
  issues and PRs share one number space); a delivery carrying neither is
  ignored as today; add unit tests for both payload shapes and the
  neither-case

## 3. Debounced wake-up cycles

- [ ] 3.1 Replace the immediate per-delivery cycle scheduling in
  `src/agent.ts` with a per-issue debounce: an accepted delivery persisted
  to the `FileWebhookQueue` resets a per-issue timer (default 5 seconds);
  when the timer expires the agent runs one evidence-gated `pollOnce()`
  cycle for that issue through the existing per-issue queue path and marks
  every pending item for that issue processed; a max-wait cap (default 30
  seconds from the first delivery of a burst) forces the cycle under a
  continuous stream; the cancellation guard evaluation is unchanged; add
  unit tests for coalescing (review + review_comment → one cycle),
  per-issue timer independence, and the max-wait cap

## 4. Cross-issue delegation serialization

- [ ] 4.1 Add a global delegation lock (agent-level mutex) held by the
  `delegate_to_worker` tool for the worker's full run, so only one worker
  delegation is in flight at a time; a webhook-triggered evidence-gated
  cycle for another issue waits for the lock before starting (the delivery
  stays durably queued and is marked processed only after the cycle runs);
  the in-flight delegation is never canceled or interleaved by an arriving
  event; add unit tests (issue 42 mid-delegation + issue 43 review →
  issue 43's cycle is deferred until the delegation completes, then runs;
  the in-flight delegation is unaffected)

## 5. Documentation

- [ ] 5.1 Update `docs/architecture.md` (expanded event scope, wake-up +
  debounce posture, cross-issue delegation serialization) and
  `CHANGELOG.md`

## 6. Verification

- [ ] 6.1 Run `npm run build && npm run lint && npm run typecheck && npm test`
  and `openspec validate --all --strict`; verify all pass
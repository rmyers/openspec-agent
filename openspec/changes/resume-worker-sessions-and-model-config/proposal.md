# Proposal

Branch: `change/resume-worker-sessions-and-model-config`. No GitHub issue — direct maintainer request following a review of how the agent calls the model.

## Why

Workers are started blank on every delegation even though per-issue session directories persist: `SessionManager.create()` always starts a new session file, so stage-boundary compaction writes a summary that is never read, and the manager (running on the small model) must re-narrate issue content and workflow context into every free-text task prompt. Separately, the model geometry registered with the SDK (`contextWindow`, `maxTokens`) is hardcoded, and the manager snapshot ships full bodies for up to 20 comments per issue every poll — including long-processed ones — bloating the manager context and the untrusted payload handed to it.

## What Changes

- Worker sessions for an issue resume the issue's most recent persisted session instead of always starting fresh; stage-boundary compaction then actually feeds the next stage. First delegation for an issue still starts a new session.
- The delegation tool contract changes: the manager's task prompt no longer needs to restate issue content, branch conventions, or workflow instructions — only the new instruction and any unprocessed maintainer feedback verbatim. Worker rules stay where they are (worker system prompt).
- The manager snapshot includes full comment bodies only for comments memory shows as unprocessed; processed comments appear with id, author, role, and timestamp only. The 20-comment cap stays.
- Model context window and max output tokens become environment-configurable (with the current hardcoded values as defaults), so the SDK's compaction and tool-output truncation track the real model.

Out of scope: restricting manager or worker tool sets (custom tools, allowlists) and proxy-side or GitHub-side push enforcement — tracked as a separate hardening effort; the manager-model split (`SMALL_MODEL_NAME` fallback) is already specified and unchanged.

## Capabilities

### New Capabilities

(none — all changes amend existing capabilities)

### Modified Capabilities

- `pi-session-management`: worker sessions resume the issue's most recent persisted session; delegation contract assumes workers carry prior-stage (compacted) context
- `manager-loop`: snapshot comment bodies limited to unprocessed comments
- `deployment`: new environment variables for model context window and max output tokens

## Impact

- `src/agent.ts` — worker session creation (`SessionManager.create` → resume), `createModelRuntime` model registration, snapshot building path
- `src/manager.ts` — `buildSnapshot` comment-body filtering, `delegateParams`/tool description wording
- `src/worker.ts` — worker rules text only if it references blank-start assumptions
- `src/config.ts`, `src/config-loader.ts` — new env vars
- `src/test/` — unit tests for resume selection, snapshot filtering, and config parsing
- `docs/architecture.md`, `docs/usage.md` — session-lifecycle and config documentation

## Approval

status: proposed

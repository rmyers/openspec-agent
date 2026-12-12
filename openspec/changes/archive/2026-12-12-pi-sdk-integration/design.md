# Design

## Context

The current agent implementation uses `execSync` to shell out to CLI tools (openspec, gh, git). This is brittle, hard to test, and provides no resume safety. The project needs to integrate with the Pi.dev SDK (`@earendil-works/pi-coding-agent`) which provides a TypeScript API for embedding an agent session with full control over tools, sessions, and model access.

Key constraints from the project context:
- All changes must be resume-safe: commit each step and push as needed
- Session state lives in `.pi/sessions/` (per issue) and must never be committed
- TypeScript strict mode is required; no implicit any
- Minimal dependencies; prefer stdlib

## Goals / Non-Goals

**Goals:**
- Replace CLI-based workflow with Pi.dev SDK integration
- Implement resume-safe state tracking via git commit messages
- Isolate credentials in a proxy service (no secrets in agent container)
- Support complete workflow: propose → apply → archive
- Deploy via Docker Compose for isolation

**Non-Goals:**
- Multi-repository support (single repo per agent instance)
- Dynamic maintainer discovery (hardcoded list only)
- Custom notification channels (GitHub comments only)
- Automatic label transitions (human responsible)

## Decisions

### 1. Use Pi.dev SDK instead of CLI execSync

**Decision**: Replace all `execSync` calls with Pi SDK `createAgentSession()` and `session.prompt()`.

**Rationale**:
- Pi SDK provides typed TypeScript API with proper error handling
- Session persistence is built-in (`.pi/sessions/`)
- Better control over tools, models, and extensions
- Enables streaming and event subscription for progress tracking

**Alternatives considered**:
- Keep CLI approach with better error handling: Rejected because it doesn't solve the fundamental brittleness
- Use Pi RPC mode: Rejected because in-process SDK is simpler and provides better type safety

### 2. State tracking via git commit messages

**Decision**: Use `agent-status:` tags in commit messages to track workflow state.

**Rationale**:
- Git is already the source of truth for code state
- Commit messages are human-readable and inspectable
- Enables resume from any machine by fetching the branch
- No additional database or state file needed
- Aligns with "resume-safe" requirement

**Alternatives considered**:
- SQLite database: Rejected because it adds complexity and isn't human-readable
- JSON state file: Rejected because it can get out of sync with git state
- GitHub issue labels only: Rejected because labels don't capture granular progress (e.g., which task number)

**State tags**:
- `agent-status: proposed` - Proposal created and commented
- `agent-status: pr-created` - Draft PR opened
- `agent-status: applied-task-N` - Task N completed during apply
- `agent-status: pr-ready` - All tasks done, PR marked ready
- `agent-status: archived` - Spec archived and PR merged

### 3. Proxy service for credential injection

**Decision**: Run a separate proxy container that injects SSH keys, LLM API tokens, and GitHub tokens.

**Rationale**:
- Agent container has no direct access to secrets
- Proxy can be configured with static credentials at startup
- Network isolation prevents credential leakage
- Single service handles all three credential types (LLM, GitHub, SSH)

**Alternatives considered**:
- Environment variables in agent container: Rejected because secrets would be visible in container env
- Secrets mounted as files: Rejected because file permissions are harder to manage than env vars
- Separate proxy per credential type: Rejected because one service is simpler to operate

**Proxy endpoints**:
- `/v1/*` - LLM API requests (inject API token, forward to provider)
- Git operations - SSH agent or token injection
- GitHub API - Token injection for `gh` CLI

### 4. Hardcoded maintainer list

**Decision**: Use a configuration value with a hardcoded list of maintainer usernames.

**Rationale**:
- Simple to implement and understand
- No external API calls needed
- Human responsible for keeping list accurate
- Matches the "human ultimately responsible" principle

**Alternatives considered**:
- GitHub API to check repo permissions: Rejected because it adds latency and complexity
- Organization membership check: Rejected because not all projects use orgs
- Dynamic list via config file: Rejected because env vars are simpler for Docker

### 5. Docker Compose for deployment

**Decision**: Use Docker Compose to run agent and proxy containers together.

**Rationale**:
- Isolates the agent from the host machine
- Easy to configure via environment variables
- Network isolation between containers
- Persistent volumes for session storage

**Alternatives considered**:
- Kubernetes: Rejected because it's overkill for a single agent instance
- systemd services: Rejected because Docker provides better isolation
- Single container with both services: Rejected because it defeats the isolation goal

### 6. Branch naming convention

**Decision**: Use `issue-<number>` for all branches (e.g., `issue-42`).

**Rationale**:
- Simple and predictable
- Matches the issue number for easy lookup
- No collision with other branch naming schemes

**Alternatives considered**:
- `agent/issue-<number>`: Rejected because it's longer and the `agent/` prefix doesn't add value
- `<username>/issue-<number>`: Rejected because the agent is the actor, not a user

### 7. Session storage location

**Decision**: Use Pi SDK's default `.pi/sessions/` directory, mounted as a Docker volume.

**Rationale**:
- Pi SDK handles session persistence automatically
- Volume ensures sessions survive container restarts
- Directory is in `.gitignore` so sessions are never committed

**Alternatives considered**:
- Custom session directory: Rejected because Pi SDK's default is well-tested
- In-memory sessions only: Rejected because it breaks resume safety

## Risks / Trade-offs

**Risk**: Git commit message parsing could fail if commits are rewritten or rebased.
→ **Mitigation**: Agent reads the latest commit on the branch; if state is inconsistent with labels, it logs a warning and waits for human intervention.

**Risk**: Proxy service becomes a single point of failure.
→ **Mitigation**: Docker Compose restart policies; proxy is stateless so restart is fast.

**Risk**: Hardcoded maintainer list gets out of date.
→ **Mitigation**: Human responsibility; bot reminds maintainers to update config when needed.

**Risk**: Pi SDK session corruption or loss.
→ **Mitigation**: Sessions are stored in a Docker volume with backup strategies; agent can recreate session from git state if needed.

**Risk**: CI check for archive could block legitimate merges.
→ **Mitigation**: Clear error message tells human what to do; human can override if needed.

**Trade-off**: Git-based state tracking is simpler but less flexible than a database.
→ **Accepted**: Simplicity and human-readability outweigh the need for complex queries.

**Trade-off**: Single proxy service handles multiple credential types.
→ **Accepted**: Operational simplicity outweighs the theoretical benefit of separation.

## Migration Plan

1. **Remove existing code**: Delete `src/agent.ts` and related files
2. **Add dependencies**: Install `@earendil-works/pi-coding-agent`
3. **Implement core agent**: Build new agent with Pi SDK integration
4. **Implement proxy**: Create proxy service for credential injection
5. **Create Docker setup**: Write Docker Compose config and Dockerfiles
6. **Add CI check**: Implement archive verification in CI
7. **Test workflow**: Run through propose → apply → archive cycle
8. **Deploy**: Start Docker Compose services on target machine

**Rollback strategy**: Keep the old code in git history; can revert to previous commit if needed.

## Open Questions

None - all design decisions are resolved based on the exploration discussion.

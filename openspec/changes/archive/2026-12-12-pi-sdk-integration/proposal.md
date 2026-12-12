# Proposal

## Why

The current agent implementation uses `execSync` to shell out to CLI tools (openspec, gh, git), making it brittle and difficult to maintain. We need to replace this with a proper integration using the Pi.dev SDK, which provides a TypeScript API for embedding an agent session with full control over tools, sessions, and model access. This will enable resume-safe workflows, better error handling, and cleaner architecture.

## What Changes

- **BREAKING**: Remove existing `src/agent.ts` implementation that uses `execSync` for all operations
- Replace CLI-based workflow with Pi.dev SDK integration using `createAgentSession()` and `session.prompt()`
- Add proxy service for credential injection (SSH keys, LLM API tokens, GitHub tokens)
- Implement state tracking via git commit messages with `agent-status:` tags
- Add maintainer verification using hardcoded username list
- Create Docker Compose setup to isolate the agent from the host machine
- Implement complete workflow state machine: propose → apply → archive
- Add CI check to ensure specs are archived before PR merge

## Capabilities

### New Capabilities

- `issue-polling`: Polls GitHub for issues with agent labels and filters by maintainer authorization
- `pi-session-management`: Manages Pi.dev SDK sessions per issue with persistence in `.pi/sessions/`
- `proxy-auth`: Proxy service that injects SSH keys, LLM API tokens, and GitHub tokens into requests
- `workflow-propose`: Handles issue proposal creation and maintainer feedback loop
- `workflow-apply`: Handles change implementation with per-task commits and PR management
- `workflow-archive`: Handles spec archiving and PR merge with CI verification
- `state-tracking`: Tracks workflow state via git commit messages for resume safety
- `deployment`: Docker Compose setup isolating agent and proxy services

### Modified Capabilities

None - this is a complete replacement of the existing implementation.

## Impact

- **Dependencies**: Add `@earendil-works/pi-coding-agent` for Pi SDK integration
- **Architecture**: Complete rewrite of agent logic from CLI-based to SDK-based
- **Deployment**: New Docker Compose setup with agent and proxy containers
- **Configuration**: New config for maintainer usernames, proxy endpoints, and Pi model settings
- **State Management**: Shift from filesystem-only state to git-based state tracking with commit message tags
- **Security**: All credentials isolated in proxy service, agent container has no direct access to secrets

## Out of Scope

- Multi-repository support (single repo per agent instance)
- Dynamic maintainer discovery (hardcoded list only)
- Custom notification channels (GitHub comments only for now)
- Automatic label transitions (human responsible for changing labels)

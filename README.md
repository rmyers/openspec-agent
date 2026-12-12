# OpenSpec Agent

Agent that polls a configured git repo for labeled issues and executes OpenSpec changes via the pi.dev SDK.

## Overview

The OpenSpec Agent automates the workflow of proposing, implementing, and archiving OpenSpec changes based on GitHub issues. It uses the Pi.dev SDK to run LLM-powered workflows and maintains state through git commits for resume safety.

## Workflow

1. **Propose**: Issue labeled `agent:propose` triggers proposal creation
2. **Apply**: Issue labeled `agent:apply` triggers implementation with per-task commits
3. **Archive**: Issue labeled `agent:archive` triggers spec archiving and PR merge

## Architecture

- **Agent Container**: Runs the polling loop and Pi SDK sessions
- **Go Proxy Container**: Custom Go binary that injects credentials and logs all requests
  - LLM API token injection for `/v1/*` requests
  - GitHub token injection for all other requests (default)
  - Request logging with custom user agent: `openspec-agent-proxy/1.0`
  - Single static binary (~10MB), no runtime dependencies
- **State Tracking**: Uses git commit messages with `agent-status:` tags for resume safety

## Setup

### Prerequisites

- Docker and Docker Compose
- Node.js 24+
- GitHub repository with issue labels configured

### Configuration

Create a `.env` file with the following variables:

```env
REPO_URL=https://github.com/your-org/your-repo
MAINTAINERS=user1,user2,user3
POLL_INTERVAL=60000
LLM_API_KEY=your-api-key
LLM_API_URL=https://api.anthropic.com
GITHUB_TOKEN=your-github-token
```

### Running with Docker Compose

```bash
docker-compose up -d
```

This starts both the agent and proxy containers with proper isolation.

### Running Locally

```bash
# Install dependencies
npm install

# Build
npm run build

# Run tests
npm test

# Start agent
npm start
```

## CI Integration

The CI pipeline includes a check that verifies specs are archived before merging PRs with the `agent:archive` label. This prevents out-of-order merges and ensures workflow integrity.

### Archive Check

When a PR has the `agent:archive` label:
1. CI checks if the spec is archived in `openspec/changes/archive/`
2. If not archived, the check fails with a clear error message
3. The agent must archive the spec before the PR can be merged

## Development

### Available Commands

```bash
make help          # Show all available commands
make install       # Install dependencies
make build         # Compile TypeScript
make lint          # Lint source files
make typecheck     # Type-check TypeScript
make test          # Run tests with node:test
make test-watch    # Run tests in watch mode
make check         # Run all checks (lint, typecheck, test)
make all           # Clean install, build, and run all checks
```

### Project Structure

```
openspec-agent/
├── src/                 # TypeScript source
│   ├── agent.ts        # Main agent implementation
│   ├── config.ts       # Configuration types
│   └── test/           # Test files
├── proxy-go/           # Go proxy service for credential injection
│   ├── main.go         # Proxy server implementation
│   ├── go.mod          # Go module definition
│   └── Dockerfile      # Multi-stage build for minimal image
├── openspec/           # OpenSpec runtime state
│   ├── changes/        # Active changes
│   └── specs/          # Project specifications
├── docs/               # Architecture documentation
├── Dockerfile          # Agent container
└── docker-compose.yml  # Service orchestration
```

## State Tracking

The agent tracks workflow state through git commit messages:

- `agent-status: proposed` - Proposal created and commented
- `agent-status: pr-created` - Draft PR opened
- `agent-status: applied-task-N` - Task N completed during apply
- `agent-status: pr-ready` - All tasks done, PR marked ready
- `agent-status: archived` - Spec archived and PR merged

This enables resume safety: if the agent restarts, it can read the latest state from the branch and continue from where it left off.

## Maintainer Verification

Only issues and comments from users in the configured maintainer list are processed. This ensures only authorized users can trigger agent workflows.

## Session Management

Each issue gets its own Pi SDK session stored in `.pi/sessions/<issue-number>/`:
- Sessions are isolated per issue
- Session state persists across agent restarts
- Sessions are deleted when the PR is merged or closed
- The `.pi/sessions/` directory is in `.gitignore`

## Documentation

- [Architecture](docs/architecture.md) - Detailed system architecture and design decisions
- [AGENTS.md](AGENTS.md) - Project instructions and conventions

## License

ISC

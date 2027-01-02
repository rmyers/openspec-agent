# OpenSpec Agent

Agent that polls a configured git repo for labeled issues and executes OpenSpec changes via the pi.dev SDK.

## Overview

The OpenSpec Agent automates the workflow of proposing, implementing, and archiving OpenSpec changes based on GitHub issues. It uses the Pi.dev SDK to run LLM-powered workflows; workflow state derives from pull request state, with `memory.md` and `tasks.md` as the fine-grained resume record.

## Workflow

The agent polls for issues with the `agent` label. Once an issue is labeled, the agent processes it through three phases:

1. **Propose**: Agent creates a proposal and comments on the issue
2. **Apply**: Agent creates a draft PR and implements changes with per-task commits
3. **Archive**: Agent syncs and archives the spec on the branch; the human re-approves and merges the PR

## Architecture

- **Agent Container**: Runs the polling loop and Pi SDK sessions
- **Go Proxy Container**: Custom Go binary that injects credentials and logs all requests
  - LLM API token injection for `/v1/*` requests
  - GitHub token injection for all other requests (default)
  - Request logging with custom user agent: `openspec-agent-proxy/1.0`
  - Single static binary (~10MB), no runtime dependencies
- **State Tracking**: Derives workflow state from pull request state (draft/ready, reviews, CI) with `memory.md` and `tasks.md` as the resume record

## Documentation

- [Getting Started](docs/getting-started.md) - Step-by-step setup on a Mac, from toolchain to running stack
- [Usage Guide](docs/usage.md) - Setup, configuration, GitHub access, and troubleshooting
- [Architecture](docs/architecture.md) - Detailed system architecture and design decisions
- [Specifications](openspec/specs/README.md) - System capabilities and requirements index
- [AGENTS.md](AGENTS.md) - Project instructions and conventions
- [CHANGELOG.md](CHANGELOG.md) - Changelog

Serve documentation locally with `npm run docs`.

## Setup

### Prerequisites

- Docker and Docker Compose
- Node.js 24+
- GitHub repository with issue labels configured

### Configuration

Create a `.env` file with the following variables:

```env
GITHUB_OWNER=your-org
GITHUB_REPO=your-repo
MAINTAINERS=user1,user2,user3
POLL_INTERVAL=60000
PROXY_URL=http://proxy:8080
LLM_API_URL=https://api.anthropic.com
LLM_API_KEY=your-llm-api-key
GITHUB_TOKEN=your-github-token
# Optional: webhook intake via smee. WEBHOOK_SECRET is sensitive — provide
# it through the deployment environment and never commit it. When either
# value is missing or empty, the agent runs on polling alone.
WEBHOOK_SMEE_URL=https://smee.io/your-channel
WEBHOOK_SECRET=your-webhook-secret
```

See [docs/usage.md](docs/usage.md) for detailed configuration and GitHub setup instructions.

### SSH signing key

Every commit the agent creates is SSH-signed. The private key lives only in the
proxy container, delivered as a Docker Compose secret; the agent container signs
through the proxy's ssh-agent-protocol socket (`SSH_AUTH_SOCK`) using stock
`ssh-keygen` and never holds the key.

```bash
mkdir -p secrets
ssh-keygen -t ed25519 -f secrets/git_signing_key -N ''
chmod 400 secrets/git_signing_key
# The proxy container runs as uid 1001 and refuses group/world-readable keys:
chown 1001:1001 secrets/git_signing_key   # Linux hosts; adjust for Docker Desktop
```

`secrets/git_signing_key.pub` is mounted read-only into the agent container for
`user.signingKey`. Register the public key on the GitHub account that authors
the commits so GitHub reports them as verified. Both containers run as non-root
and refuse to start as root or with loose key permissions.

### Repository prerequisites

Enable **require review after changes** in the target repository's branch
protection (approvals are dismissed when new commits are pushed). The workflow
relies on this: each approval is consumed by the transition it authorizes —
apply on draft-PR approval, ready-for-review on completed tasks, sync & archive
on ready-PR approval — and the human re-approves and merges.

### Running with Docker Compose

```bash
docker-compose up -d
```

This starts both the agent and proxy containers with proper isolation.

### Running Locally

For development, run the agent in Docker with file watching:

```bash
make dev
```

This starts both containers with the agent's source mounted and Node.js watching for changes.

## CI Integration

The CI pipeline includes a check that verifies specs are archived before merging. This prevents out-of-order merges and ensures workflow integrity.

### Archive Check

On every pull request to `main`:
1. CI checks if the spec is archived in `openspec/changes/archive/`
2. If not archived, the check fails with a clear error message
3. The agent must archive the spec before the PR can be merged

## Development

We use openspec to build manage changes to the project. [View Specs](./openspec/specs/)

### Project Structure

```
openspec-agent/
├── src/                 # TypeScript source
│   ├── agent.ts        # Main agent implementation
│   ├── config.ts       # Configuration types
│   ├── config-loader.ts # Environment variable loader
│   ├── index.ts        # Entry point
│   └── test/           # Test files
├── proxy/              # Go proxy service for credential injection
│   ├── main.go         # Proxy server implementation
│   ├── go.mod          # Go module definition
│   └── Dockerfile      # Multi-stage build for minimal image
├── openspec/           # OpenSpec runtime state
│   ├── changes/        # Active changes
│   └── specs/          # Project specifications
├── docs/               # Documentation (usage, architecture)
├── Dockerfile          # Agent container
└── docker-compose.yml  # Service orchestration
```

## State Tracking

Workflow state derives from the pull request itself — there are no checkpoint commits:

- Draft vs ready (`isDraft`) — proposal stage vs ready for review
- `reviewDecision` — approvals and change requests drive the transitions
- CI check status on the PR head — failing checks owe the agent a fix
- `tasks.md` checkboxes on the branch — apply progress

`memory.md` is the fine-grained record of decisions. This enables resume safety: if the agent restarts, it reconstructs state from the PR, memory, and tasks, and continues from where it left off.

## Maintainer Verification

Only issues and comments from users in the configured maintainer list are processed. This ensures only authorized users can trigger agent workflows.

## Session Management

Each issue gets its own Pi SDK session stored in `.pi/sessions/<issue-number>/`:
- Sessions are isolated per issue
- Session state persists across agent restarts
- Sessions are deleted when the PR is merged or closed
- The `.pi/sessions/` directory is in `.gitignore`

## License

ISC

### Available Commands

<!-- AUTO-GENERATED: START make help-md -->
| Command | Description |
|---------|-------------|
| `make help` | Show this help message |
| `make help-md` | Generate markdown help for README |
| `make install` | Install dependencies |
| `make setup` | Install dependencies and build the project |
| `make build` | Compile TypeScript |
| `make lint` | Lint source files |
| `make typecheck` | Type-check TypeScript |
| `make test` | Run tests with node:test |
| `make test-watch` | Run tests in watch mode |
| `make start` | Start the agent |
| `make dev` | Run agent in dev mode with file watching |
| `make docs` | Serve documentation locally with docsify |
| `make proxy-build` | Build Go proxy binary |
| `make proxy-test` | Run Go proxy tests |
| `make proxy-clean` | Remove Go proxy build artifacts |
| `make clean` | Remove build artifacts and dependencies |
| `make check` | Run all checks (lint, typecheck, tests) |
| `make all` | Clean install, build, and run all checks |
<!-- AUTO-GENERATED: END make help-md -->

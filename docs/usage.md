# Usage Guide

This guide explains how to set up and run the OpenSpec Agent.

## Prerequisites

- **For Docker Compose**: Docker and Docker Compose
- **For local execution**: Node.js 24+, `git`, and GitHub CLI (`gh`)
- **GitHub repository** with issue labels configured (see [GitHub Setup](#github-setup))

## Configuration

Create a `.env` file in the project root with the following variables:

```env
# GitHub repository URL
REPO_URL=https://github.com/your-org/your-repo

# Comma-separated list of maintainer usernames (who can trigger workflows)
MAINTAINERS=alice,bob,carol

# Poll interval in milliseconds (default: 60000 = 1 minute)
POLL_INTERVAL=60000

# Proxy URL for credential injection (default: http://proxy:8080)
PROXY_URL=http://proxy:8080

# LLM Provider configuration (used by proxy container)
LLM_API_URL=https://api.anthropic.com
LLM_API_KEY=your-llm-api-key

# GitHub token (used by proxy container; injected into git + API requests)
GITHUB_TOKEN=your-github-token

# Optional username for git Basic auth (GitHub ignores it for PAT auth)
GIT_AUTH_USERNAME=

# Model selection (used by the agent for various tasks)
MODEL_NAME=claude-sonnet-4-5
SMALL_MODEL_NAME=claude-haiku-4-5
```

### Environment Variables

| Variable | Required | Default | Description |
|----------|----------|---------|-------------|
| `REPO_URL` | Yes | - | GitHub repository URL to poll |
| `MAINTAINERS` | Yes | - | Comma-separated list of authorized usernames |
| `POLL_INTERVAL` | No | `60000` | Polling interval in milliseconds |
| `PROXY_URL` | No | `http://proxy:8080` | Proxy service endpoint |
| `LLM_API_URL` | Yes* | - | LLM provider API endpoint (*proxy only) |
| `LLM_API_KEY` | Yes* | - | LLM provider API key (*proxy only) |
| `GITHUB_TOKEN` | Yes* | - | GitHub personal access token (*proxy only) |
| `GIT_AUTH_USERNAME` | No | `openspec-agent` | Username for git Basic auth (*proxy only; ignored by GitHub for PATs) |
| `MODEL_NAME` | No | SDK/proxy default | Primary model for implementation/apply tasks |
| `SMALL_MODEL_NAME` | No | SDK/proxy default | Smaller model for triage/classification tasks |

*Required for proxy container, not for agent container.

## Model Selection

The agent reads two optional model variables from the environment:

- `MODEL_NAME` — the primary model used for implementation/apply work.
- `SMALL_MODEL_NAME` — a smaller, cheaper model intended for lightweight tasks.

The planned use is a **triage step**: a session first runs with `SMALL_MODEL_NAME` to inspect an issue/branch and decide how it should be processed, then hands off to `MODEL_NAME` for the actual work. This routing is not implemented yet — the variables are plumbed through `AgentConfig` (`config.modelName`, `config.smallModelName`) and are ready to be resolved into Pi SDK `Model` objects when the triage/task-routing work is built. Until then, sessions use the SDK/proxy default model.

## GitHub Setup

The agent needs GitHub access to poll issues, create PRs, and comment. You have two options:

### Option 1: Fine-Grained Personal Access Token (Quick Start)

Best for testing and single-repository setups.

1. Go to **Settings → Developer settings → Personal access tokens → Fine-grained tokens**
2. Click **Generate new token**
3. Configure:
   - **Token name**: `openspec-agent` (or any name)
   - **Expiration**: Choose based on your security policy
   - **Repository access**: Select **Only select repositories** and choose your target repo
   - **Permissions**:
     - **Contents**: Read and write (push commits, create branches)
     - **Issues**: Read and write (list and comment on issues)
     - **Pull requests**: Read and write (create and manage PRs)
4. Click **Generate token** and copy it
5. Set `GITHUB_TOKEN` in your `.env` file

### Option 2: GitHub App (Production)

Recommended for production use. GitHub Apps provide short-lived installation tokens and narrow permissions.

1. Go to **Settings → Developer settings → GitHub Apps**
2. Click **New GitHub App**
3. Configure:
   - **GitHub App name**: `openspec-agent` (or any name)
   - **Homepage URL**: Your repository URL
   - **Callback URL**: Leave blank
4. Under **Permissions**, set:
   - **Contents**: Read and write
   - **Issues**: Read and write
   - **Pull requests**: Read and write
5. Under **Where can this GitHub App be?**, select **Only on this account**
6. Click **Create GitHub App**
7. Install the app:
   - Go to your app's settings page
   - Click **Install app** in the left sidebar
   - Select your account and grant access to the target repository
8. Generate a installation token or use the app's credentials with your proxy
9. Set `GITHUB_TOKEN` in your `.env` file

### Create Issue Labels

Create these labels in your repository (Issues → Labels):

- `agent:propose` - Triggers proposal creation
- `agent:apply` - Triggers implementation
- `agent:archive` - Triggers spec archiving and PR merge

### Configure Maintainers

Add the GitHub usernames of people who should be able to trigger agent workflows to the `MAINTAINERS` variable in `.env`. Only issues and comments from these users will be processed.

## Git Authentication via Proxy (HTTPS)

The agent container holds **no SSH keys and no credentials**. git authenticates through the proxy container, which injects a GitHub token into requests. This keeps secrets away from the agent — and therefore away from the Pi SDK's file/bash tools, which run as the same user and could otherwise read anything in the container.

How it works:

1. The entrypoint configures git to rewrite `https://github.com/` → `http://proxy:8080/git/` (via `url.insteadOf`).
2. git clone/push/pull talks plain HTTP to the proxy on the Docker network.
3. The proxy strips the `/git` prefix, forwards to `https://github.com` over TLS, and injects an `Authorization: Basic` header built from `GITHUB_TOKEN`.
4. The token lives only in the proxy container's environment — it never enters the agent container's filesystem, so the SDK cannot read it.

### Requirements

- Set `GITHUB_TOKEN` in `.env` (proxy container). It needs **Contents: read/write** on the target repo (to push) plus **Issues** and **Pull requests: read/write** (for the `gh` workflow).
- `GIT_AUTH_USERNAME` is optional — the username part of git's Basic auth. GitHub ignores it when authenticating with a PAT (it only requires a non-empty value); it defaults to `openspec-agent`.

### Commits are unsigned

Because no SSH/GPG key exists in the agent container, commits are **not signed**. This is a deliberate trade-off: signing would require a private key inside the container where the SDK's tools could read it. Verified/signed commits would need an isolated signing service (out of scope for now).

### Verify

With `GITHUB_TOKEN` set, confirm git authenticates through the proxy:

```bash
docker compose up -d
# The entrypoint clones REPO_URL into /app/repo on start. Confirm it worked and
# that git can reach GitHub through the proxy:
docker compose exec agent git -C /app/repo remote -v
docker compose exec agent git -C /app/repo ls-remote --exit-code origin HEAD
```

A successful `ls-remote` means the proxy injected a valid token and GitHub accepted it.

### Notes

- The agent container runs as a non-root `nodejs` user (uid 1001).
- `GIT_TERMINAL_PROMPT=0` is set, so git fails fast instead of hanging on a credential prompt.
- On startup the entrypoint clones `REPO_URL` into `/app/repo` (the `repo-data` volume) if it is not already a git repo, and fetches on subsequent starts. If the clone fails, it retries up to 5 times and then exits so the container restart policy retries.
- The entrypoint waits up to 15s for `http://proxy:8080/health` before cloning, so the proxy is ready.

## Running the Agent

### Docker Compose (Recommended)

Docker Compose runs both the agent and proxy containers with proper credential isolation.

```bash
# Build and start both containers
docker-compose up -d

# View logs
docker-compose logs -f

# Stop containers
docker-compose down
```

The agent container has no direct access to secrets. All credentials are injected by the proxy container.

### Local Execution

For development and testing without Docker.

```bash
# Install dependencies
npm install

# Build TypeScript
npm run build

# Start the agent (requires .env file)
npm start
```

**Prerequisites for local execution**:
- `git` and `gh` (GitHub CLI) must be installed and authenticated
- The agent shells out to these tools, so they must be available in your PATH

## Workflow

The agent processes GitHub issues through three phases:

1. **Propose** (`agent:propose` label)
   - Agent creates a proposal and comments on the issue
   - Maintainers review and provide feedback
   - Change label to `agent:apply` when ready

2. **Apply** (`agent:apply` label)
   - Agent creates a draft PR and implements changes
   - Each task is committed with `agent-status:` tags for resume safety
   - PR is marked ready when all tasks complete

3. **Archive** (`agent:archive` label)
   - Agent merges the PR and archives the spec
   - CI verifies the spec is archived before merge

## Viewing Documentation

Serve the documentation locally with docsify:

```bash
npm run docs
```

This starts a local server at `http://localhost:3000` with live reload. The documentation is served from the `docs/` folder with sidebar navigation.

## Troubleshooting

### Agent fails to start

**Error**: `REPO_URL environment variable is required` or `MAINTAINERS environment variable is required`

**Solution**: Ensure your `.env` file contains `REPO_URL` and `MAINTAINERS`.

### Agent can't access GitHub

**Error**: Authentication failures when polling issues or creating PRs

**Solution**:
- Verify `GITHUB_TOKEN` is set correctly in `.env`
- Check that the token has the required permissions (Contents, Issues, Pull requests)
- For Docker Compose, ensure the proxy container is running: `docker-compose ps`

### Agent not responding to issues

**Checklist**:
- Issue has one of the agent labels (`agent:propose`, `agent:apply`, `agent:archive`)
- Issue author is in the `MAINTAINERS` list
- Agent container is running: `docker-compose logs agent`
- Proxy container is running: `docker-compose logs proxy`

### Docker build fails

**Error**: `gh: not found` or package installation errors

**Solution**: The Dockerfile uses `apk add` to install `git` and `gh`. If the build fails, check that:
- Your Docker daemon has internet access
- The Alpine edge community repository is accessible
- You can customize packages via the `PACKAGES` build arg if needed

## Additional Resources

- [Architecture Documentation](architecture.md) - System design and implementation details
- [AGENTS.md](../AGENTS.md) - Project conventions and instructions

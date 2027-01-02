# Usage Guide

This guide explains how to set up and run the OpenSpec Agent.

## Prerequisites

- **For Docker Compose**: Docker and Docker Compose
- **For local execution**: Node.js 24+, `git`, and GitHub CLI (`gh`)
- **GitHub repository** with issue labels configured (see [GitHub Setup](#github-setup))

## Configuration

Create a `.env` file in the project root with the following variables:

```env
# GitHub repository owner and name (all URLs are constructed from these)
GITHUB_OWNER=your-org
GITHUB_REPO=your-repo

# Comma-separated list of maintainer usernames (who can trigger workflows)
MAINTAINERS=alice,bob,carol

# Poll interval in milliseconds (default: 3600000 = 1 hour)
POLL_INTERVAL=3600000

# Proxy URL for credential injection (default: http://proxy:8080)
PROXY_URL=http://proxy:8080

# LLM Provider configuration (used by proxy container)
LLM_API_URL=https://api.anthropic.com
LLM_API_KEY=your-llm-api-key

# GitHub token (used by proxy container; injected into git + API requests)
GITHUB_TOKEN=your-github-token

# Optional username for git Basic auth (GitHub ignores it for PAT auth)
GIT_AUTH_USERNAME=

# Model selection (MODEL_NAME is required; sessions run through the LLM proxy)
MODEL_NAME=claude-sonnet-4-5
SMALL_MODEL_NAME=claude-haiku-4-5
```

### Environment Variables

| Variable | Required | Default | Description |
|----------|----------|---------|-------------|
| `GITHUB_OWNER` | Yes | - | GitHub repository owner |
| `GITHUB_REPO` | Yes | - | GitHub repository name |
| `MAINTAINERS` | Yes | - | Comma-separated list of authorized usernames |
| `POLL_INTERVAL` | No | `3600000` | Polling interval in milliseconds |
| `PROXY_URL` | No | `http://proxy:8080` | Proxy service endpoint |
| `LLM_API_URL` | Yes* | - | LLM provider API endpoint (*proxy only) |
| `LLM_API_KEY` | Yes* | - | LLM provider API key (*proxy only) |
| `GITHUB_TOKEN` | Yes* | - | GitHub personal access token (*proxy only) |
| `GIT_AUTH_USERNAME` | No | `openspec-agent` | Username for git Basic auth (*proxy only; ignored by GitHub for PATs) |
| `MODEL_NAME` | Yes | - | Model ID served by the LLM endpoint (used by worker Pi SDK sessions) |
| `SMALL_MODEL_NAME` | No | - | Smaller model used by the manager session; falls back to `MODEL_NAME` when unset |
| `MODEL_CONTEXT_WINDOW` | No | `128000` | Context window registered with the Pi SDK for every model (set to your model's real window so SDK compaction triggers on time) |
| `MODEL_MAX_TOKENS` | No | `8192` | Maximum output tokens registered with the Pi SDK for every model |

*Required for proxy container, not for agent container.

## Model Selection

The agent reads two model variables from the environment:

- `MODEL_NAME` — **required**. The model ID served by the LLM endpoint; per-issue worker Pi SDK sessions run with this model through the proxy.
- `SMALL_MODEL_NAME` — optional. The model used by the **manager session**, which owns the workflow decision loop (reading shared memory, deciding what work each issue needs, delegating to workers). When unset, the manager falls back to `MODEL_NAME`.

Sessions register a single `openspec-proxy` provider pointing at `${PROXY_URL}/v1` with a placeholder API key; the proxy replaces it with the real `LLM_API_KEY`, so no LLM secret enters the agent container. Both models are registered on that provider: worker sessions select `MODEL_NAME`, the manager session selects `SMALL_MODEL_NAME` (or `MODEL_NAME` when the small model is not configured).

Two optional variables set the model geometry registered with the SDK for every model:

- `MODEL_CONTEXT_WINDOW` — defaults to `128000`. Set it to the context window of the model you actually run (for example `32768` for a smaller model) so the SDK's own compaction and truncation track reality instead of an optimistic default.
- `MODEL_MAX_TOKENS` — defaults to `8192`. The maximum output tokens per model response.

Both accept only positive integers; a missing or malformed value falls back to the default and logs that it was ignored, so a typo never fails startup.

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

   > **Warning:** Fine-grained PATs only grant write access to repositories **owned by the token's resource owner**. If the token's account is merely a *collaborator* on the target repository (e.g. the repo belongs to another user), writes fail with `403 Resource not accessible by personal access token` — reads of public repositories still work, which makes this easy to misdiagnose. In that case use a **classic PAT** with the `repo` scope from the token's account (classic tokens honor collaborator invitations), or a GitHub App (Option 2). See [GitHub's fine-grained PAT limitations](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens#fine-grained-personal-access-tokens-limitations).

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

### Create the agent label

Create this label in your repository (**Issues → Labels**):

- `agent` — opt-in label that triggers the agent to process the issue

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
# The entrypoint clones the repo (constructed from GITHUB_OWNER/GITHUB_REPO)
# into /app/repo on start. Confirm it worked and that git can reach GitHub
# through the proxy:
docker compose exec agent git -C /app/repo remote -v
docker compose exec agent git -C /app/repo ls-remote --exit-code origin HEAD
```

A successful `ls-remote` means the proxy injected a valid token and GitHub accepted it.

### Notes

- The agent container runs as a non-root `nodejs` user (uid 1001).
- `GIT_TERMINAL_PROMPT=0` is set, so git fails fast instead of hanging on a credential prompt.
- On startup the entrypoint constructs the clone URL from `GITHUB_OWNER`/`GITHUB_REPO` and clones it into `/app/repo` (the `repo-data` volume) if it is not already a git repo, and fetches on subsequent starts. If the clone fails, it retries up to 5 times and then exits so the container restart policy retries.
- The entrypoint waits up to 15s for `http://proxy:8080/health` before cloning, so the proxy is ready.

### GitHub API via Proxy (gh CLI)

The agent also reaches the GitHub API through the proxy. `gh`'s high-level commands (`gh issue list`, `gh pr create`, ...) cannot be pointed at a custom base URL — `GH_HOST` forces HTTPS and enterprise API paths — so the agent calls `gh api` with full proxy URLs instead (e.g. `http://proxy:8080/repos/OWNER/REPO/issues`).

- The agent container holds only a **non-secret placeholder** `GH_TOKEN` (`proxy-injected`): `gh` refuses to run without a token, but it never sends `GH_TOKEN` to non-github.com hosts, and the proxy injects the real `Authorization` header upstream anyway.
- Requests travel as plain HTTP to the proxy on the Docker network, so no secret is required inside the agent container.
- API requests carry the internal `X-Issue-Number` header, so the proxy logs them with issue attribution (same mechanism as LLM requests).

Verify with:

```bash
docker compose exec agent gh api "http://proxy:8080/repos/OWNER/REPO" --jq .full_name
```

A successful response means the proxy injected a valid token and GitHub accepted it.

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

### Docker Volumes

Two named volumes persist agent state across container restarts:

- `repo-data` → `/app/repo` — the working git clone
- `pi-sessions` → `/app/.pi/sessions` — per-issue Pi SDK sessions

View their contents through the running container:

```bash
docker compose exec agent ls -la /app/repo
docker compose exec agent ls -la /app/.pi/sessions
```

Or inspect them directly (volume names are prefixed with the compose project name):

```bash
docker run --rm -v openspec-agent_repo-data:/data alpine ls -la /data
docker run --rm -v openspec-agent_pi-sessions:/data alpine ls -laR /data
```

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

## Status Dashboard

The dashboard is a separate, read-only container (service `dashboard`,
container `openspec-dashboard`) that shows the agent's live state. It never
writes state and never touches the polling loop: the shared `pi-sessions`
volume is mounted read-only.

### Viewing the dashboard

Start it with the rest of the stack:

```bash
docker compose up -d dashboard
```

Then open `http://localhost:3001` (the port comes from `DASHBOARD_PORT`,
default 3001). The dashboard requires password authentication: you must enter the configured `DASHBOARD_PASSWORD` before seeing any agent state. The password is set in your `.env` file and passed to the dashboard container via `docker-compose.yml`.

**Fail-closed behavior**: if `DASHBOARD_PASSWORD` is missing or empty, the dashboard serves nothing (503 on every route) instead of running open. This ensures a misconfigured deploy never silently exposes agent state.

After successful login, the page renders four things, all sourced from the agent's
session state files via `GET /api/status`:

- **Last poll time** — when the agent last rewrote its evidence file
- **Current poll interval** — the effective interval in force, including any
  `openspec-agent.json` override
- **Active issues** — issues with an open (unmerged) PR or a tracked issue
  branch, with labels and PR state
- **Recent activity** — the newest 20 issue/PR comments (authors and
timestamps only, never bodies)

A corrupt or missing state file never breaks the view: it reports what it can
see.

### Controlling polling and webhooks

`openspec-agent.json` at the repository root is the control surface for agent
behavior: feature toggles and the poll frequency override. Webhook intake
settings come from the `WEBHOOK_SMEE_URL` and `WEBHOOK_SECRET` environment
variables, read once at startup. The polling loop reads the config file first
each cycle, so flag and frequency changes take effect without a redeploy or
restart. See [openspec-agent.json: feature flag and poll frequency control
surface](flags.md) for the full contract; the quick version:

- **Enable/disable a feature**: set it to `false` under `features` (a feature
  not listed is enabled). The built-in `webhook` flag gates the smee listener.
- **Adjust poll frequency**: set `pollIntervalMs` (integer milliseconds; `0`
  disables polling entirely). Omit it to fall back to the configured
  `POLL_INTERVAL`.
- **Configure webhooks**: set `WEBHOOK_SMEE_URL` (your smee tunnel URL) and
  `WEBHOOK_SECRET` (the shared secret GitHub uses to sign deliveries) in the
  container environment. When either is missing or empty, the agent runs on
  polling alone.

```bash
docker compose exec agent sh -c 'cat > /app/repo/openspec-agent.json <<EOF
{
  "features": {
    "status-dashboard": true,
    "webhook": true
  },
  "pollIntervalMs": 3600000
}
EOF'
```

**Webhook setup**: create a channel at [smee.io](https://smee.io), set
`WEBHOOK_SMEE_URL` to the channel URL and `WEBHOOK_SECRET` to your secret in
the deployment environment, and point your GitHub repository's webhook at the
channel URL with `content-type: application/json` and the same secret, and
select only the **Issues** and **Issue comments** events. The agent verifies
every delivery's `X-Hub-Signature-256` signature, authorizes the actor
against `MAINTAINERS`, and triggers an immediate evidence-gated cycle;
deliveries are queued per issue, and a newer update cancels an in-flight
action for that issue only when the session's issue, branch, and head sha all
match.

**Secret handling**: `WEBHOOK_SECRET` is sensitive — provide it through the
deployment environment (compose `.env` / orchestrator secrets) and never
commit it. A `webhook` section left over in `openspec-agent.json` from the
previous layout is ignored with a warning naming the new environment
variables.

A missing or malformed file (unparsable JSON, wrong shape, or an invalid poll
interval) falls back to defaults — all features on, the configured
`POLL_INTERVAL` — with a warning logged. The config layer can never wedge the
agent.

## Workflow

The agent polls for issues with the `agent` label. Once an issue is labeled, the agent processes it through three phases:

1. **Propose**
   - Agent creates a proposal and comments on the issue
   - Maintainers review and provide feedback

2. **Apply**
   - Agent creates a draft PR and implements changes
   - Each task is checked off in `tasks.md` and committed and pushed; the PR and tasks are the state record
   - PR is marked ready when all tasks complete

3. **Archive**
   - Agent syncs and archives the spec on the branch; the human re-approves and merges the PR
   - CI verifies the spec is archived before merge

## Viewing Documentation

Serve the documentation locally with docsify:

```bash
npm run docs
```

This starts a local server at `http://localhost:3000` with live reload. The documentation is served from the `docs/` folder with sidebar navigation.

## Troubleshooting

### Agent fails to start

**Error**: `GITHUB_OWNER environment variable is required`, `GITHUB_REPO environment variable is required`, or `MAINTAINERS environment variable is required`

**Solution**: Ensure your `.env` file contains `GITHUB_OWNER`, `GITHUB_REPO`, and `MAINTAINERS`.

### Agent can't access GitHub

**Error**: Authentication failures when polling issues or creating PRs

**Solution**:
- Verify `GITHUB_TOKEN` is set correctly in `.env`
- Check that the token has the required permissions (Contents, Issues, Pull requests)
- For Docker Compose, ensure the proxy container is running: `docker-compose ps`

### Agent not responding to issues

**Checklist**:
- Issue has the `agent` label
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

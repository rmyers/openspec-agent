# Getting Started

This guide walks through setting up the OpenSpec Agent on a Mac from a clean
machine: installing the toolchain, configuring credentials, generating an SSH
signing key, and starting the agent, proxy, and dashboard containers.

## What you'll set up

The agent runs as three containers orchestrated by Docker Compose:

| Container | Role |
|-----------|------|
| `agent` | Polls GitHub for labeled issues and runs the Pi SDK workflows |
| `proxy` | Injects credentials (LLM + GitHub tokens), signs commits through its ssh-agent socket |
| `dashboard` | Read-only status view of the agent's session state |

The agent container holds **no secrets**. All credentials live in the proxy
container, and the signing private key is a Docker Compose secret mounted into
the proxy only. See [Architecture](architecture.md) for the full design.

## Before you begin

You'll need:

- A Mac (Apple Silicon or Intel) with admin access to install software
- An internet connection
- A GitHub account and the repository you want the agent to work on

## Step 1 — Install the toolchain

### Install Homebrew

If you don't already have Homebrew (the macOS package manager), install it:

```bash
/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
```

Follow the prompts, then make sure `brew` is on your `PATH` — the installer
prints the exact commands for your Mac.

### Install Docker Desktop

Docker Desktop for Mac includes the Docker engine and Docker Compose
(`docker compose`). Install it from
[docker.com](https://www.docker.com/products/docker-desktop/), or with
Homebrew:

```bash
brew install --cask docker
```

Launch Docker Desktop once and wait until the whale icon in the menu bar says
**"Docker Desktop is running."**

> **Note:** On Apple Silicon Macs, Docker Desktop runs containers inside a
> Linux virtual machine. Everything below happens in that VM, so the same
> commands work on Apple Silicon and Intel Macs.

### Install Node.js, git, and the GitHub CLI

The agent runs inside a container that bundles its own Node.js, `git`, and
`gh`. You still want these on your Mac for local development and to run the
tooling yourself:

```bash
brew install node git gh
```

The project pins a Node.js version in `.nvmrc`. If you use
[nvm](https://github.com/nvm-sh/nvm), run `nvm install` from the repo root to
pick it up.

## Step 2 — Get the code

Clone the repository and change into it:

```bash
git clone https://github.com/<owner>/openspec-agent.git
cd openspec-agent
```

## Step 3 — Configure the environment

Copy the example environment file and fill in your values:

```bash
cp .env.example .env
```

Open `.env` in your editor and set at least these variables:

```env
# GitHub repository the agent works on (all URLs are built from these)
GITHUB_OWNER=your-org
GITHUB_REPO=your-repo

# Comma-separated GitHub usernames allowed to trigger workflows
MAINTAINERS=alice,bob,carol

# Poll interval in milliseconds (default: 3600000 = 1 hour)
POLL_INTERVAL=3600000

# LLM provider the proxy injects the API key for
LLM_API_URL=https://api.anthropic.com
LLM_API_KEY=your-llm-api-key

# GitHub token the proxy injects into git + API requests
GITHUB_TOKEN=your-github-token

# Model IDs used by the agent's Pi SDK sessions
MODEL_NAME=claude-sonnet-4-5
SMALL_MODEL_NAME=claude-haiku-4-5
```

See the [Usage Guide](usage.md) for the complete list of variables, their
defaults, and how model selection works.

## Step 4 — Create the SSH signing key

Every commit the agent creates is SSH-signed. The private key lives only in the
proxy container, delivered as a Docker Compose secret; the agent signs through
the proxy's ssh-agent-protocol socket and never holds the key.

Generate an ed25519 key and lock down its permissions:

```bash
mkdir -p secrets
ssh-keygen -t ed25519 -f secrets/git_signing_key -N ''
chmod 400 secrets/git_signing_key
```

The proxy **refuses to start** with a key that is readable by group or other,
so `chmod 400` (owner-only) is required. On a Mac the key is owned by your
user — that's fine; the proxy only checks that group and other have no access.

Register the **public** key on the GitHub account that will author the commits,
so GitHub reports them as verified. Copy it to your clipboard:

```bash
pbcopy < secrets/git_signing_key.pub
```

Then paste it into GitHub under **Settings → SSH and GPG keys → New GPG/SSH
key**, choosing **Signing Key**.

> **Note:** `secrets/` is gitignored, so the key is never committed.

## Step 5 — Set up GitHub

The agent needs GitHub access to poll issues, create pull requests, and comment.

### Create a token

You have two options.

**Option 1: Fine-grained Personal Access Token (quick start)**

Best for testing and single-repository setups.

1. Go to **Settings → Developer settings → Personal access tokens →
   Fine-grained tokens**
2. Click **Generate new token**
3. Set **Repository access** to **Only select repositories** and choose your
   target repo
4. Under **Permissions**, set:
   - **Contents**: Read and write
   - **Issues**: Read and write
   - **Pull requests**: Read and write
5. Click **Generate token** and copy it into `GITHUB_TOKEN` in `.env`

> **Warning:** Fine-grained PATs only grant write access to repositories
> **owned by the token's resource owner**. If the token's account is merely a
> *collaborator* on the target repository, writes fail with
> `403 Resource not accessible by personal access token`. In that case use a
> **classic PAT** with the `repo` scope, or a GitHub App.

**Option 2: GitHub App (production)**

Recommended for production use. GitHub Apps provide short-lived installation
tokens and narrow permissions. See the [Usage Guide](usage.md#github-setup)
for the full walkthrough.

### Create the agent label

Create this label in your repository (**Issues → Labels**):

- `agent` — opt-in label that triggers the agent to process the issue

### Configure maintainers

Add the GitHub usernames of the people who should be able to trigger agent
workflows to the `MAINTAINERS` variable in `.env`. Only issues and comments
from these users are processed.

### Enable required reviews

Enable **require review after changes** in the target repository's branch
protection (approvals are dismissed when new commits are pushed). The workflow
relies on this: each approval is consumed by the transition it authorizes, and
a human re-approves and merges.

## Step 6 — Start the stack

Build and start all three containers:

```bash
docker compose up -d
```

This builds the agent and proxy images, starts both containers with proper
credential isolation, and brings up the dashboard.

## Step 7 — Verify it's running

Check that the containers are up:

```bash
docker compose ps
```

Watch the agent's logs:

```bash
docker compose logs -f agent
```

Confirm git can reach GitHub through the proxy:

```bash
docker compose exec agent git -C /app/repo ls-remote --exit-code origin HEAD
```

A successful `ls-remote` means the proxy injected a valid token and GitHub
accepted it.

Open the dashboard at [http://localhost:3001](http://localhost:3001) to see
the agent's live state: last poll time, current poll interval, active issues,
and recent activity.

## Running in development mode

For development, run the agent in Docker with file watching:

```bash
make dev
```

This starts both containers with the agent's source mounted and Node.js watching
for changes. The Docker Compose path ensures credential isolation and that the
agent never has direct access to secrets.

## Where to go next

- [Usage Guide](usage.md) — full configuration reference, GitHub setup, and
  troubleshooting
- [Architecture](architecture.md) — system design and implementation details
- [openspec-agent.json](flags.md) — the feature flag and poll frequency control surface

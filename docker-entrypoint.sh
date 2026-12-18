#!/bin/sh
# Container entrypoint: configures git for HTTPS-through-proxy auth, SSH commit
# signing through the proxy's agent socket, and prepares the working repo
# clone before handing off to the agent process.
#
# No credentials live in this container. git talks plain HTTP to the
# credential-injection proxy (see docker-compose.yml), which forwards to
# GitHub over HTTPS and injects the token from its own environment. There is
# no ~/.ssh and no private key here: commits are SSH-signed by stock ssh-keygen
# delegating to the proxy's ssh-agent-protocol socket (SSH_AUTH_SOCK), which
# holds the private key. The container refuses to run as root.

REPO_PATH="${REPO_PATH:-/app/repo}"
GITHUB_OWNER="${GITHUB_OWNER:-}"
GITHUB_REPO="${GITHUB_REPO:-}"
PROXY_URL="${PROXY_URL:-http://proxy:8080}"
GIT_AUTHOR_NAME="${GIT_AUTHOR_NAME:-OpenSpec Agent}"
GIT_AUTHOR_EMAIL="${GIT_AUTHOR_EMAIL:-agent@localhost}"
SIGNING_PUB_KEY="${SIGNING_PUB_KEY:-/run/secrets/git_signing_key.pub}"

log() { echo "[entrypoint] $*"; }

# Hardening guard: the image declares a non-root USER; running as root means
# the deployment is misconfigured and secrets could be read directly.
if [ "$(id -u)" = "0" ]; then
  log "error: refusing to run as root; the agent image must declare a non-root USER"
  exit 1
fi

# Fail fast instead of hanging on a credential prompt in a non-interactive container.
export GIT_TERMINAL_PROMPT=0

# --- Git identity ----------------------------------------------------------
git config --global user.name "$GIT_AUTHOR_NAME"
git config --global user.email "$GIT_AUTHOR_EMAIL"
git config --global init.defaultBranch main
git config --global pull.rebase false

# --- SSH commit signing through the proxy's agent socket -------------------
# git invokes stock ssh-keygen (gpg.ssh.program default), which signs via the
# agent at SSH_AUTH_SOCK; the proxy holds the private key. The public key is
# mounted read-only for git's user.signingKey and for verify-commit.
# commit.gpgSign makes signing mandatory: without it git would silently push
# unsigned commits even though the signing config below is present.
git config --global gpg.format ssh
git config --global gpg.ssh.program ssh-keygen
git config --global commit.gpgSign true
if [ -f "$SIGNING_PUB_KEY" ]; then
  git config --global user.signingKey "$SIGNING_PUB_KEY"
  # allowed_signers format for git verify-commit: "<principal> <keytype> <base64>"
  awk '{print "openspec-agent", $1, $2}' "$SIGNING_PUB_KEY" > /tmp/git_allowed_signers
  git config --global gpg.ssh.allowedSignersFile /tmp/git_allowed_signers
else
  log "warning: $SIGNING_PUB_KEY not found; commits will fail closed (signing is required)"
fi
if [ -n "$SSH_AUTH_SOCK" ]; then
  log "commits will be SSH-signed via agent socket $SSH_AUTH_SOCK"
else
  log "warning: SSH_AUTH_SOCK not set; commit signing will fail"
fi

# --- Route github.com HTTPS through the credential-injection proxy ---------
# git will request http://<proxy>/git/... ; the proxy strips /git, forwards to
# https://github.com over TLS, and injects Basic auth from its GITHUB_TOKEN.
if [ -n "$PROXY_URL" ]; then
  git config --global url."${PROXY_URL}/git/".insteadOf "https://github.com/"
  log "routing git github.com traffic through ${PROXY_URL}/git/"
fi

# --- Wait for the proxy to be ready (best effort, bounded) -----------------
if command -v wget >/dev/null 2>&1; then
  attempts=0
  until wget -q -O /dev/null "${PROXY_URL}/health" 2>/dev/null; do
    attempts=$((attempts + 1))
    if [ "$attempts" -ge 15 ]; then
      log "warning: proxy ${PROXY_URL} not ready after ${attempts}s; proceeding anyway"
      break
    fi
    sleep 1
  done
  if [ "$attempts" -lt 15 ]; then
    log "proxy ready"
  fi
fi

# --- Working repo ----------------------------------------------------------
# The clone URL is constructed from GITHUB_OWNER/GITHUB_REPO; the insteadOf
# rewrite above routes it through the proxy, so no full URL is ever entered.
if [ -n "$GITHUB_OWNER" ] && [ -n "$GITHUB_REPO" ]; then
  REPO_URL="https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}.git"
  if [ ! -d "$REPO_PATH/.git" ]; then
    log "cloning $REPO_URL into $REPO_PATH"
    mkdir -p "$REPO_PATH"
    attempts=0
    until git clone "$REPO_URL" "$REPO_PATH"; do
      attempts=$((attempts + 1))
      if [ "$attempts" -ge 5 ]; then
        log "error: clone failed after ${attempts} attempts; exiting so the restart policy retries"
        exit 1
      fi
      log "warning: clone failed (attempt ${attempts}); retrying in 5s"
      sleep 5
    done
    log "clone complete"
  else
    log "repo present at $REPO_PATH; fetching latest"
    git -C "$REPO_PATH" fetch --all --prune || log "warning: fetch failed"
  fi
else
  log "GITHUB_OWNER/GITHUB_REPO not set; skipping clone"
fi

log "starting: $*"
exec "$@"

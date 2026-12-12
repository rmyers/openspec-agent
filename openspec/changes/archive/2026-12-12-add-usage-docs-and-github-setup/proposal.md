# Proposal

## Why

The agent logic (`src/agent.ts`) and the Docker Compose workflow exist, but the documented run paths do not work: `src/index.ts` is a stub that prints a TODO, `docker-compose.yml` builds the proxy from a nonexistent `./proxy-go`, and `.env.example` lists variables the proxy never reads. There is also no guide explaining how to configure GitHub access (token/app, labels, maintainer allowlist) to run the agent. This change adds that documentation and fixes the run paths so the docs describe a working setup.

## What Changes

- **Add `docs/usage.md`**: step-by-step guide — prerequisites, configuration, GitHub user/app setup (fine-grained PAT vs GitHub App, required permissions, the `agent:propose`/`agent:apply`/`agent:archive` labels, the `MAINTAINERS` allowlist), and running locally + via Docker Compose. Grounded in research of agent workflows (Claude Code GitHub Action, GitHub Apps guidance).
- **Add docsify for structured docs serving**: install `docsify-cli` as a dev dependency, add `docs/_sidebar.md` for navigation, and provide an `npm run docs` script to serve the docs locally with zero build step.
- **Update `README.md`**: fix the project structure (`proxy/`, not `proxy-go/`), align the configuration section with the variables the proxy actually reads, and link to the usage docs.
- **Fix `src/index.ts`**: read env (`REPO_URL`, `MAINTAINERS`, `POLL_INTERVAL`, `PROXY_URL`) into `AgentConfig`, validate required config, and start the `Agent` poll loop. This implements the existing `deployment` spec's "Configurable via environment variables" and "Missing required config fails startup" requirements.
- **Fix `docker-compose.yml`**: proxy build context `./proxy-go` → `./proxy`.
- **Align `.env.example`**: with the proxy's actual variables (`LLM_API_KEY`, `LLM_API_URL`, `GITHUB_TOKEN`, `PROXY_URL`).

## Capabilities

### New Capabilities

None.

### Modified Capabilities

None. This change is documentation plus implementation alignment with the existing `deployment` capability (specified in the unarchived `pi-sdk-integration` change). The fixes implement behavior `deployment` already requires; no spec-level requirement is added or changed. This change sets `skip_specs: true`.

## Impact

- **Code**: `src/index.ts`, `docker-compose.yml`, `.env.example`. No change to `src/agent.ts` logic. No new dependencies.
- **Docs**: new `docs/usage.md`, updated `README.md`.
- **Branch**: `add-usage-docs-and-github-setup`. No GitHub issue (direct request).

## Out of Scope

- GitHub App authentication as a new auth method (docs cover PAT/GitHub App setup for the existing `GITHUB_TOKEN` config only).
- Changes to `src/agent.ts` polling/workflow logic.
- Webhook-based triggering (the agent stays poll-based).
- Multi-repository support.

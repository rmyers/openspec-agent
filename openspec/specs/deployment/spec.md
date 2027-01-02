# deployment Specification

## Purpose

Docker Compose setup that isolates the agent and proxy services from the host machine, providing secure credential injection and network isolation.

## Requirements

### Requirement: Docker Compose orchestrates agent and proxy
The system SHALL use Docker Compose to run the agent container and proxy container together.

#### Scenario: Services start together
- **WHEN** the user runs `docker-compose up`
- **THEN** both the agent and proxy containers start and are connected via Docker network

#### Scenario: Services restart independently
- **WHEN** one container crashes
- **THEN** Docker Compose can restart just that container without affecting the other

### Requirement: Agent container has no direct credential access
The agent container SHALL NOT have access to SSH keys, API tokens, or GitHub credentials directly.

#### Scenario: Agent uses proxy for all external requests
- **WHEN** the agent needs to call an LLM API, GitHub API, or push to git
- **THEN** the request is routed through the proxy container which injects credentials

#### Scenario: Agent container has minimal environment
- **GIVEN** the agent container starts
- **WHEN** the container environment is inspected
- **THEN** it contains no secrets, tokens, or SSH keys

### Requirement: Proxy container holds all credentials
The proxy container SHALL be the only container with access to credentials, provided via environment variables or mounted secrets.

#### Scenario: Credentials loaded from environment
- **GIVEN** credential environment variables are set in the Docker Compose config
- **WHEN** the proxy container starts
- **THEN** it loads the credentials and is ready to inject them

#### Scenario: Credentials not accessible from agent
- **WHEN** the agent container attempts to read proxy credentials
- **THEN** the credentials are not accessible (separate containers, separate filesystems)

### Requirement: Network isolation between containers
The agent and proxy SHALL communicate over an internal Docker network, not through host-exposed ports.

#### Scenario: Internal network communication
- **GIVEN** the agent needs to reach the proxy at `http://proxy:8080`
- **WHEN** the agent sends a request
- **THEN** the request travels over the Docker internal network, not through localhost or host ports

#### Scenario: Proxy not exposed to host
- **WHEN** the Docker Compose config is inspected
- **THEN** the proxy container does not expose ports to the host machine

### Requirement: Persistent session storage
The agent container SHALL have a persistent volume for `.pi/sessions/` that survives container restarts.

#### Scenario: Sessions survive restart
- **GIVEN** a session exists in `.pi/sessions/42/`
- **WHEN** the agent container restarts
- **THEN** the session data is still available

#### Scenario: Sessions not committed to git
- **WHEN** the agent creates session files
- **THEN** the `.pi/sessions/` directory is in `.gitignore` and never committed

### Requirement: Configurable via environment variables
The system SHALL be configurable via environment variables for GitHub
repository owner/name, maintainer list, poll interval, proxy endpoints, and
webhook intake (`WEBHOOK_SMEE_URL`, `WEBHOOK_SECRET`). The webhook secret
SHALL be provided through the deployment environment and SHALL NOT be
committed to the repository. Feature-flag and poll-frequency overrides
remain in the repo-root `openspec-agent.json` config file (see
`polling-flags`). The default `POLL_INTERVAL` SHALL be 3600000 ms (hourly).

#### Scenario: Configuration via env vars
- **GIVEN** environment variables `GITHUB_OWNER`, `GITHUB_REPO`, `MAINTAINERS`,
  and `POLL_INTERVAL` are set
- **WHEN** the agent container starts
- **THEN** the agent uses these values for configuration

#### Scenario: Webhook configured via env vars
- **GIVEN** `WEBHOOK_SMEE_URL` and `WEBHOOK_SECRET` are set in the container
  environment
- **WHEN** the agent container starts
- **THEN** the webhook listener starts from the environment, with no webhook
  values in any file

#### Scenario: Missing required config fails startup
- **GIVEN** a required environment variable is not set
- **WHEN** the container starts
- **THEN** the container fails to start with a clear error message

#### Scenario: Webhook configured without env vars
- **GIVEN** a deployment that previously configured webhooks in
  `openspec-agent.json` has not set `WEBHOOK_SMEE_URL` or `WEBHOOK_SECRET`
- **WHEN** the agent container starts
- **THEN** the agent starts successfully without a webhook listener and logs
  the migration warning from the leftover config section

#### Scenario: Missing webhook config runs polling-only
- **GIVEN** `WEBHOOK_SMEE_URL` or `WEBHOOK_SECRET` is not set or is empty
- **WHEN** the container starts
- **THEN** the agent starts successfully without a webhook listener

### Requirement: Containers run as non-root
The agent and proxy containers SHALL each run as a non-root user: the proxy image SHALL declare a non-root `USER`, and the agent container SHALL keep running as its existing non-root user. No container process SHALL run as root.

#### Scenario: Proxy runs as non-root
- **WHEN** the proxy container runs
- **THEN** its process runs as a non-root user declared by the image

#### Scenario: Agent runs as non-root
- **WHEN** the agent container runs
- **THEN** its process runs as the non-root user (uid 1001)

### Requirement: Refuse to start with overly permissive permissions
The proxy SHALL refuse to start — exiting with a clear error before loading any credential — when running as root or when the signing key file is readable by group or other. The agent entrypoint SHALL refuse to start when running as root. The ssh-agent socket SHALL be accessible only to the shared non-root user, not world-writable.

#### Scenario: Proxy refuses root
- **GIVEN** the proxy container is started as root
- **WHEN** the proxy initializes
- **THEN** it exits with a clear error and loads no credentials

#### Scenario: Proxy refuses loose key permissions
- **GIVEN** the signing key file is group- or world-readable
- **WHEN** the proxy initializes
- **THEN** it exits with a clear error

#### Scenario: Agent refuses root
- **GIVEN** the agent container is started as root
- **WHEN** the entrypoint runs
- **THEN** it exits with a clear error before configuring git or cloning

#### Scenario: Agent socket not world-writable
- **GIVEN** the proxy has started and created the ssh-agent socket
- **WHEN** the socket's permissions are inspected
- **THEN** it is owned by the shared non-root user and not writable by other users

### Requirement: Model geometry is environment-configurable
The agent SHALL accept optional environment variables `MODEL_CONTEXT_WINDOW` and `MODEL_MAX_TOKENS` that set the context window and maximum output tokens registered with the Pi SDK for the models it serves through the proxy. When unset, the agent SHALL fall back to the built-in defaults (context window 128000, max output tokens 8192), preserving current behavior. Both values SHALL apply to the main model and the manager model.

#### Scenario: Defaults without env vars
- **GIVEN** `MODEL_CONTEXT_WINDOW` and `MODEL_MAX_TOKENS` are not set
- **WHEN** the agent registers its models with the SDK
- **THEN** the models carry the built-in defaults (context window 128000, max output tokens 8192)

#### Scenario: Overrides via env vars
- **GIVEN** `MODEL_CONTEXT_WINDOW=32768` and `MODEL_MAX_TOKENS=4096` are set
- **WHEN** the agent registers its models with the SDK
- **THEN** every registered model carries context window 32768 and max output tokens 4096

#### Scenario: Malformed values fall back to defaults
- **GIVEN** `MODEL_CONTEXT_WINDOW` is set to a non-positive or non-numeric value
- **WHEN** the agent starts
- **THEN** the built-in default for the context window applies and the agent logs that the value was ignored

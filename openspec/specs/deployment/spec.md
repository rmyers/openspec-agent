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
The system SHALL be configurable via environment variables for GitHub repository owner/name, maintainer list, poll interval, and proxy endpoints.

#### Scenario: Configuration via env vars
- **GIVEN** environment variables `GITHUB_OWNER`, `GITHUB_REPO`, `MAINTAINERS`, `POLL_INTERVAL` are set
- **WHEN** the agent container starts
- **THEN** the agent uses these values for configuration

#### Scenario: Missing required config fails startup
- **GIVEN** a required environment variable is not set
- **WHEN** the container starts
- **THEN** the container fails to start with a clear error message

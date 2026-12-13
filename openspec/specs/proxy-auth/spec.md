# proxy-auth Specification

## Purpose

Custom Go proxy service that injects LLM API tokens and GitHub tokens into requests, logs all requests with a custom user agent, and isolates credentials from the agent container.

## Requirements

### Requirement: Inject LLM API tokens into requests
The proxy SHALL intercept requests to LLM provider APIs and inject the configured authentication token.

#### Scenario: Pi request through proxy
- **GIVEN** the proxy runs at `http://proxy:8080`
- **WHEN** Pi SDK sends a request to `http://proxy:8080/v1/messages`
- **THEN** the proxy injects the configured API token and forwards to the actual LLM provider

#### Scenario: Proxy rejects unconfigured paths
- **WHEN** a request arrives at a path not matching `/v1*` or `/git*`
- **THEN** the proxy rejects the request with an error

### Requirement: Inject GitHub tokens for CLI operations
The proxy SHALL provide GitHub authentication tokens for `gh` CLI and git operations.

#### Scenario: Git operations through proxy
- **WHEN** the agent performs git operations via `/git/*` endpoints
- **THEN** the proxy injects the configured GitHub token for authentication

#### Scenario: gh CLI authenticated through proxy
- **WHEN** the agent runs `gh` CLI commands via `/git/*` endpoints
- **THEN** the proxy provides the GitHub token for API authentication

### Requirement: Log all requests with custom user agent
The proxy SHALL log all requests as structured records containing method, path, source address, and duration, plus the issue number when the request carries issue attribution, and SHALL render log output in a human-readable console format. When forwarding a request upstream, the proxy SHALL set a User-Agent that identifies the proxy and includes the issue number when attribution is provided.

#### Scenario: Request logging
- **WHEN** the proxy receives any request
- **THEN** it logs the request method, path, source IP, and completion duration

#### Scenario: Custom user agent
- **WHEN** the proxy forwards a request to an upstream service
- **THEN** it sets the User-Agent header to `openspec-agent-proxy/1.0`

#### Scenario: User agent includes issue number
- **GIVEN** a request arrives with issue attribution for issue 42
- **WHEN** the proxy forwards the request to an upstream service
- **THEN** it sets the User-Agent header to `openspec-agent-proxy/1.0 (issue-42)`

#### Scenario: Log record includes issue attribution
- **WHEN** the proxy logs a request that carries issue attribution for issue 42
- **THEN** the log record includes issue 42 alongside method, path, source address, and duration

### Requirement: Issue attribution header handling
The proxy SHALL read issue attribution from the `X-Issue-Number` request header, treat it as internal, and validate it as a positive integer before using it.

#### Scenario: Invalid attribution is ignored
- **WHEN** a request arrives with an `X-Issue-Number` header whose value is not a positive integer
- **THEN** the proxy treats the request as unattributed, using the base User-Agent `openspec-agent-proxy/1.0` and logging without an issue number

#### Scenario: Attribution header is not forwarded
- **GIVEN** a request arrives with a valid `X-Issue-Number` header
- **WHEN** the proxy forwards the request to an upstream service
- **THEN** the forwarded request does not include the `X-Issue-Number` header

### Requirement: Static credential configuration
The proxy SHALL be configured with a static set of credentials at startup, not derived from the host user.

#### Scenario: Credentials loaded at startup
- **GIVEN** the proxy container starts with environment variables for tokens
- **WHEN** the proxy initializes
- **THEN** it loads the configured credentials and is ready to inject them

#### Scenario: Missing credentials cause startup failure
- **GIVEN** required credential environment variables are not set
- **WHEN** the proxy container starts
- **THEN** the proxy fails to start with a clear error message

### Requirement: Run as isolated service
The proxy SHALL run in its own container with no direct access to host credentials or user environment.

#### Scenario: Container isolation
- **WHEN** the proxy container runs
- **THEN** it has access only to its own filesystem and the credentials provided via configuration

#### Scenario: Network isolation
- **GIVEN** the agent container needs to reach the proxy
- **WHEN** the agent sends requests to the proxy
- **THEN** communication occurs over the Docker network, not through host ports

### Requirement: Single binary implementation
The proxy SHALL be implemented as a single static binary with no runtime dependencies.

#### Scenario: Binary deployment
- **WHEN** the proxy container is built
- **THEN** it produces a single static binary (~10MB) with no external dependencies

#### Scenario: Multi-stage Docker build
- **WHEN** the proxy Docker image is built
- **THEN** it uses a multi-stage build with Go builder stage and minimal Alpine runtime stage

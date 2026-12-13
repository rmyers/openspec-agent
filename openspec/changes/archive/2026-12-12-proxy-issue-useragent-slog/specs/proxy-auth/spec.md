# Spec Delta

## MODIFIED Requirements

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

## ADDED Requirements

### Requirement: Issue attribution header handling
The proxy SHALL read issue attribution from the `X-Issue-Number` request header, treat it as internal, and validate it as a positive integer before using it.

#### Scenario: Invalid attribution is ignored
- **WHEN** a request arrives with an `X-Issue-Number` header whose value is not a positive integer
- **THEN** the proxy treats the request as unattributed, using the base User-Agent `openspec-agent-proxy/1.0` and logging without an issue number

#### Scenario: Attribution header is not forwarded
- **GIVEN** a request arrives with a valid `X-Issue-Number` header
- **WHEN** the proxy forwards the request to an upstream service
- **THEN** the forwarded request does not include the `X-Issue-Number` header

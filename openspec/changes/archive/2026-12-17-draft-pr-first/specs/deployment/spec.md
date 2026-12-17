# Spec Delta

## ADDED Requirements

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

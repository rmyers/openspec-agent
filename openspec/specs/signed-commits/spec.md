# signed-commits Specification

## Purpose

Establishes that commits come from the real agent rather than from stolen credentials: the SSH signing secret exists only inside the proxy container, so a verified commit signature proves the committer held both the signing secret and the correct GitHub PAT (injected by the proxy) at signing time.

## Requirements

### Requirement: Commits are SSH-signed through the signing proxy
The agent SHALL create every commit — proposal artifacts and implementation — signed with an SSH key held only by the proxy container. The agent container's git SHALL be configured with `gpg.format=ssh` so stock `ssh-keygen` signs through the proxy's ssh-agent-protocol socket (`SSH_AUTH_SOCK`); no custom signing tooling SHALL be required on the git side.

#### Scenario: Commit is signed
- **WHEN** the agent commits proposal artifacts or implementation work
- **THEN** git invokes stock `ssh-keygen`, which signs via the proxy's agent socket, and the commit object carries an armored SSH signature that GitHub reports as verified

#### Scenario: Signing is fail-closed
- **WHEN** the agent socket is unreachable or the proxy's key failed to load
- **THEN** `ssh-keygen` fails and the commit is not created unsigned

### Requirement: Signing key never leaves the proxy container
The private signing key SHALL be provided to the proxy container only, via a Docker Compose secret (or equivalent read-only mount). The agent container SHALL NOT contain the private key or any other signing credential material.

#### Scenario: Key attached to the proxy only
- **WHEN** the Docker Compose config is inspected
- **THEN** the private key secret is attached to the proxy service only, and the agent container mounts only the public key (read-only) and the shared socket volume

#### Scenario: No key material in the agent container
- **WHEN** the agent container's filesystem is inspected
- **THEN** no private signing key is present

### Requirement: Signing via the ssh-agent protocol
The proxy SHALL expose an ssh-agent-protocol socket on the volume shared with the agent container, serving exactly one fixed identity (the loaded signing key); key-adding, removal, and locking requests SHALL be refused. Git's stock `ssh-keygen` SHALL sign through that socket via `SSH_AUTH_SOCK`. Each sign request SHALL be audit-logged with the key type, payload size, and the best-effort SSHSIG namespace.

#### Scenario: Signing round-trip through the agent
- **GIVEN** the proxy listens on the shared agent socket with its key loaded
- **WHEN** git invokes `ssh-keygen -Y sign` for a commit and the key is found in the agent
- **THEN** the proxy signs the presented SSHSIG data and `ssh-keygen` embeds the resulting signature in the commit

#### Scenario: The signing key cannot be mutated
- **WHEN** an agent-protocol client requests adding, removing, or locking keys
- **THEN** the proxy refuses the request and the signing key remains the one loaded at startup

### Requirement: Armored signature format
Signatures SHALL be SSHSIG signatures over the namespace and payload presented via the agent protocol, in the format git embeds in commit objects (`-----BEGIN SSH SIGNATURE-----` / `-----END SSH SIGNATURE-----` with a base64 body) and `ssh-keygen -Y verify` accepts.

#### Scenario: Signature verifies externally
- **WHEN** a signed commit's signature is extracted and verified with `ssh-keygen -Y verify -n git` against the public key
- **THEN** verification succeeds

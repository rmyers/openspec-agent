# Spec Delta

## ADDED Requirements

### Requirement: Commits are SSH-signed through the signing proxy
The agent SHALL create every commit — proposal artifacts, `agent-status:` checkpoints, and implementation — signed with an SSH key held only by the proxy container. The agent container's git SHALL be configured with `gpg.format=ssh` and a signing program (`git-sign-proxy`) that delegates signing to the proxy over a Unix socket.

#### Scenario: Commit is signed
- **WHEN** the agent commits proposal artifacts, an `agent-status:` checkpoint, or implementation work
- **THEN** the commit object carries an armored SSH signature produced by the proxy and GitHub reports the commit as verified

#### Scenario: Signing is fail-closed
- **WHEN** the signing proxy is unreachable or returns an error status
- **THEN** `git-sign-proxy` exits non-zero with the error on stderr and the commit is not created unsigned

### Requirement: Signing key never leaves the proxy container
The private signing key SHALL be provided to the proxy container only, via a Docker Compose secret (or equivalent read-only mount). The agent container SHALL NOT contain the private key or any other signing credential material.

#### Scenario: Key attached to the proxy only
- **WHEN** the Docker Compose config is inspected
- **THEN** the private key secret is attached to the proxy service only, and the agent container mounts only the public key (read-only) and the shared socket volume

#### Scenario: No key material in the agent container
- **WHEN** the agent container's filesystem is inspected
- **THEN** no private signing key is present

### Requirement: Signing client wire protocol
The `git-sign-proxy` client SHALL parse the gpg-style invocation `git-sign-proxy -Y sign -f <key.pub> -n <namespace>`, read the bytes to be signed from stdin, and forward `{namespace, payload}` to the proxy over a Unix socket using length-prefixed framing: request `[u32 nsLen][ns][u32 payloadLen][payload]`, response `[u8 status][u32 bodyLen][body]`, where status 0 means an armored signature and status 1 means an error message. The client SHALL write the armored signature to stdout on success.

#### Scenario: Successful signing round-trip
- **GIVEN** the proxy listens on the shared socket with its key loaded
- **WHEN** git invokes `git-sign-proxy -Y sign -f <key.pub> -n git` with the commit bytes on stdin
- **THEN** the client forwards the framed request, receives status 0, and writes the armored SSH signature to stdout for git to embed in the commit

#### Scenario: Proxy error surfaces as failure
- **WHEN** the proxy responds with status 1 and an error message
- **THEN** the client writes the message to stderr and exits non-zero without writing a signature

### Requirement: Armored signature format
The proxy SHALL return the signature in the armored SSH signature format (`-----BEGIN SSH SIGNATURE-----` / `-----END SSH SIGNATURE-----` with a base64 body) that git and `ssh-keygen -Y verify` accept, computed over the namespace and payload encoded as SSH strings.

#### Scenario: Signature verifies externally
- **WHEN** a signed commit's signature is extracted and verified with `ssh-keygen -Y verify -n git` against the public key
- **THEN** verification succeeds

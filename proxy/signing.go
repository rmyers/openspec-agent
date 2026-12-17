package main

import (
	"bytes"
	"crypto/rand"
	"encoding/binary"
	"errors"
	"fmt"
	"io/fs"
	"log/slog"
	"net"
	"os"
	"time"

	"golang.org/x/crypto/ssh"
	"golang.org/x/crypto/ssh/agent"
)

// Agent socket defaults. The socket lives on a volume shared with the agent
// container; both containers run as uid 1001, so the socket is created 0660
// and only the agent's non-root user can connect. The private key is a Docker
// Compose secret mounted read-only into this container only.
const (
	defaultSigningKeyPath  = "/run/secrets/git_signing_key"
	defaultAgentSocketPath = "/run/sign-sock/agent.sock"
)

// signingKeyPerm is the expected mode of the signing key file: owner-only.
const signingKeyPerm = 0o400

// agentConnTimeout caps how long one agent-protocol connection may stay open.
// ssh-keygen opens a short-lived connection per sign request; the cap reaps
// stalled or leaked connections so they cannot pin goroutines and file
// descriptors indefinitely.
const agentConnTimeout = 30 * time.Second

// validateSigningKeyFile refuses key files readable by group or other: the
// deployment expects mode 0400 owned by the proxy's non-root user, so trickery
// inside a container cannot read the key directly.
func validateSigningKeyFile(path string) error {
	info, err := os.Stat(path)
	if err != nil {
		return fmt.Errorf("signing key file: %w", err)
	}
	if perm := info.Mode().Perm(); perm&0o077 != 0 {
		return fmt.Errorf(
			"signing key file %s is group/world-readable (mode %04o); expected %04o owned by the proxy user",
			path, perm, signingKeyPerm,
		)
	}
	return nil
}

// loadSigningKey validates and parses the OpenSSH private key at path.
func loadSigningKey(path string) (ssh.Signer, error) {
	if err := validateSigningKeyFile(path); err != nil {
		return nil, err
	}
	data, err := os.ReadFile(path)
	if err != nil {
		return nil, fmt.Errorf("signing key file: %w", err)
	}
	signer, err := ssh.ParsePrivateKey(data)
	if err != nil {
		return nil, fmt.Errorf("parsing signing key: %w", err)
	}
	return signer, nil
}

// signingAgent implements agent.Agent over the loaded private key: a pure
// signing oracle exposing exactly one identity. The ssh-agent protocol has no
// policy hooks, so access control is the socket's permissions (shared volume,
// 0660, uid 1001 in both containers) and auditing is the sign-request log.
type signingAgent struct {
	signer ssh.Signer
	logger *slog.Logger
}

var _ agent.Agent = (*signingAgent)(nil)

func (a *signingAgent) List() ([]*agent.Key, error) {
	pub := a.signer.PublicKey()
	return []*agent.Key{{Format: pub.Type(), Blob: pub.Marshal()}}, nil
}

func (a *signingAgent) Sign(key ssh.PublicKey, data []byte) (*ssh.Signature, error) {
	pub := a.signer.PublicKey()
	if key == nil || !bytes.Equal(key.Marshal(), pub.Marshal()) {
		return nil, errors.New("agent: unknown key")
	}
	a.logger.Info("signing request",
		slog.String("key", pub.Type()),
		slog.Int("bytes", len(data)),
		slog.String("namespace", parseSignNamespace(data)),
	)
	return a.signer.Sign(rand.Reader, data)
}

func (a *signingAgent) Add(agent.AddedKey) error {
	return errors.New("agent: the signing key is fixed at startup")
}

func (a *signingAgent) Remove(ssh.PublicKey) error {
	return errors.New("agent: the signing key cannot be removed")
}

func (a *signingAgent) RemoveAll() error {
	return errors.New("agent: the signing key cannot be removed")
}

func (a *signingAgent) Lock([]byte) error {
	return errors.New("agent: locking is not supported")
}

func (a *signingAgent) Unlock([]byte) error {
	return errors.New("agent: locking is not supported")
}

func (a *signingAgent) Signers() ([]ssh.Signer, error) {
	return []ssh.Signer{a.signer}, nil
}

// parseSignNamespace best-effort extracts the SSHSIG namespace from the data
// being signed ("SSHSIG" magic, then a length-prefixed namespace string) for
// audit logging. It returns "" when the data is not an SSHSIG signing request.
func parseSignNamespace(data []byte) string {
	const magic = "SSHSIG"
	if len(data) < len(magic)+4 {
		return ""
	}
	if string(data[:len(magic)]) != magic {
		return ""
	}
	nsLen := binary.BigEndian.Uint32(data[len(magic) : len(magic)+4])
	if nsLen > 64 || uint32(len(data)-len(magic)-4) < nsLen {
		return ""
	}
	return string(data[len(magic)+4 : len(magic)+4+int(nsLen)])
}

// startAgentSocket listens on socketPath and serves the ssh-agent protocol in
// the background. It unlinks a stale socket first and creates the new socket
// 0660 so only the shared non-root user (the agent container) can connect.
func startAgentSocket(socketPath string, ag agent.Agent, logger *slog.Logger) (net.Listener, error) {
	if err := os.Remove(socketPath); err != nil && !errors.Is(err, fs.ErrNotExist) {
		return nil, fmt.Errorf("removing stale socket: %w", err)
	}
	ln, err := net.Listen("unix", socketPath)
	if err != nil {
		return nil, fmt.Errorf("listening on %s: %w", socketPath, err)
	}
	if err := os.Chmod(socketPath, 0o660); err != nil {
		ln.Close()
		return nil, fmt.Errorf("setting socket permissions: %w", err)
	}
	go func() {
		for {
			conn, err := ln.Accept()
			if err != nil {
				if errors.Is(err, net.ErrClosed) {
					return
				}
				logger.Error("agent socket accept failed", "err", err)
				continue
			}
			go func() {
				defer conn.Close()
				if err := conn.SetDeadline(time.Now().Add(agentConnTimeout)); err != nil {
					logger.Warn("agent connection deadline failed", "err", err)
					return
				}
				if err := agent.ServeAgent(ag, conn); err != nil && !errors.Is(err, net.ErrClosed) {
					logger.Warn("agent connection closed", "err", err)
				}
			}()
		}
	}()
	return ln, nil
}

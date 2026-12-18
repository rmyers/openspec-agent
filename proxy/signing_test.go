package main

import (
	"bytes"
	"crypto/ed25519"
	"encoding/pem"
	"io"
	"log/slog"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"golang.org/x/crypto/ssh"
	"golang.org/x/crypto/ssh/agent"
)

func testLogger() *slog.Logger {
	return slog.New(slog.NewTextHandler(io.Discard, nil))
}

// testSigningAgent returns a signing agent backed by a fresh ed25519 key.
func testSigningAgent(t *testing.T) (*signingAgent, ssh.PublicKey) {
	t.Helper()
	_, priv, err := ed25519.GenerateKey(nil)
	if err != nil {
		t.Fatalf("generating key: %v", err)
	}
	signer, err := ssh.NewSignerFromKey(priv)
	if err != nil {
		t.Fatalf("creating signer: %v", err)
	}
	return &signingAgent{signer: signer, logger: testLogger()}, signer.PublicKey()
}

// writeKeyFile writes an OpenSSH private key to a temp file with mode 0400,
// the layout the deployment expects.
func writeKeyFile(t *testing.T, priv ed25519.PrivateKey) string {
	t.Helper()
	block, err := ssh.MarshalPrivateKey(priv, "")
	if err != nil {
		t.Fatalf("marshaling private key: %v", err)
	}
	path := filepath.Join(t.TempDir(), "git_signing_key")
	if err := os.WriteFile(path, pem.EncodeToMemory(block), 0o400); err != nil {
		t.Fatalf("writing key file: %v", err)
	}
	return path
}

func TestValidateSigningKeyFile(t *testing.T) {
	dir := t.TempDir()

	ownerOnly := filepath.Join(dir, "owner-only")
	if err := os.WriteFile(ownerOnly, []byte("key"), 0o400); err != nil {
		t.Fatal(err)
	}
	if err := validateSigningKeyFile(ownerOnly); err != nil {
		t.Errorf("mode 0400 should be accepted: %v", err)
	}

	groupReadable := filepath.Join(dir, "group-readable")
	if err := os.WriteFile(groupReadable, []byte("key"), 0o440); err != nil {
		t.Fatal(err)
	}
	if err := validateSigningKeyFile(groupReadable); err == nil {
		t.Error("group-readable key file should be refused")
	}

	worldReadable := filepath.Join(dir, "world-readable")
	if err := os.WriteFile(worldReadable, []byte("key"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := validateSigningKeyFile(worldReadable); err == nil {
		t.Error("world-readable key file should be refused")
	}

	if err := validateSigningKeyFile(filepath.Join(dir, "missing")); err == nil {
		t.Error("missing key file should be refused")
	}
}

func TestLoadSigningKey(t *testing.T) {
	_, priv, err := ed25519.GenerateKey(nil)
	if err != nil {
		t.Fatal(err)
	}
	path := writeKeyFile(t, priv)

	signer, err := loadSigningKey(path)
	if err != nil {
		t.Fatalf("loadSigningKey: %v", err)
	}
	if signer.PublicKey().Type() != ssh.KeyAlgoED25519 {
		t.Errorf("unexpected key type %s", signer.PublicKey().Type())
	}

	if err := os.Chmod(path, 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := loadSigningKey(path); err == nil {
		t.Error("loose key file permissions should be refused")
	}
}

func TestSigningAgentSignsOnlyOwnKey(t *testing.T) {
	ag, pub := testSigningAgent(t)

	keys, err := ag.List()
	if err != nil {
		t.Fatalf("List: %v", err)
	}
	if len(keys) != 1 || !bytes.Equal(keys[0].Blob, pub.Marshal()) {
		t.Fatalf("List returned %d keys", len(keys))
	}

	data := []byte("SSHSIG\x00\x00\x00\x03git\x00\x00\x00\x00\x00\x00\x00\x06sha512")
	sig, err := ag.Sign(pub, data)
	if err != nil {
		t.Fatalf("Sign: %v", err)
	}
	if err := pub.Verify(data, sig); err != nil {
		t.Errorf("signature should verify: %v", err)
	}

	_, other, err := ed25519.GenerateKey(nil)
	if err != nil {
		t.Fatal(err)
	}
	otherPub, err := ssh.NewPublicKey(other.Public())
	if err != nil {
		t.Fatal(err)
	}
	if _, err := ag.Sign(otherPub, data); err == nil {
		t.Error("signing for an unknown key should be refused")
	}

	if err := ag.Add(agent.AddedKey{}); err == nil {
		t.Error("Add should be refused")
	}
	if err := ag.Remove(pub); err == nil {
		t.Error("Remove should be refused")
	}
	if err := ag.RemoveAll(); err == nil {
		t.Error("RemoveAll should be refused")
	}
	if err := ag.Lock(nil); err == nil {
		t.Error("Lock should be refused")
	}
	if err := ag.Unlock(nil); err == nil {
		t.Error("Unlock should be refused")
	}
}

func TestParseSignNamespace(t *testing.T) {
	data := []byte("SSHSIG\x00\x00\x00\x03git\x00\x00\x00\x00\x00\x00\x00\x06sha512")
	if got := parseSignNamespace(data); got != "git" {
		t.Errorf("got %q, want git", got)
	}
	if got := parseSignNamespace([]byte("not a signing request")); got != "" {
		t.Errorf("got %q, want empty", got)
	}
	if got := parseSignNamespace(nil); got != "" {
		t.Errorf("got %q, want empty", got)
	}
}

func TestAgentSocketRoundTrip(t *testing.T) {
	dir, err := os.MkdirTemp("", "sshsig")
	if err != nil {
		t.Fatal(err)
	}
	defer os.RemoveAll(dir)

	ag, pub := testSigningAgent(t)
	socketPath := filepath.Join(dir, "agent.sock")
	ln, err := startAgentSocket(socketPath, ag, testLogger())
	if err != nil {
		t.Fatalf("startAgentSocket: %v", err)
	}
	defer ln.Close()

	info, err := os.Stat(socketPath)
	if err != nil {
		t.Fatal(err)
	}
	if perm := info.Mode().Perm(); perm != 0o660 {
		t.Errorf("socket mode = %04o, want 0660", perm)
	}

	conn, err := net.Dial("unix", socketPath)
	if err != nil {
		t.Fatalf("dial: %v", err)
	}
	defer conn.Close()
	client := agent.NewClient(conn)

	keys, err := client.List()
	if err != nil {
		t.Fatalf("List: %v", err)
	}
	if len(keys) != 1 || !bytes.Equal(keys[0].Blob, pub.Marshal()) {
		t.Fatalf("List returned %d keys", len(keys))
	}

	data := []byte("SSHSIG\x00\x00\x00\x03git\x00\x00\x00\x00\x00\x00\x00\x06sha512")
	sig, err := client.Sign(keys[0], data)
	if err != nil {
		t.Fatalf("Sign: %v", err)
	}
	if err := pub.Verify(data, sig); err != nil {
		t.Errorf("signature should verify: %v", err)
	}
}

// TestSSHKeygenAgentSign exercises the full git-side chain: stock ssh-keygen
// signs through the agent socket (SSH_AUTH_SOCK), and the resulting sshsig
// verifies without the agent. Skipped when ssh-keygen is not installed.
func TestSSHKeygenAgentSign(t *testing.T) {
	if _, err := exec.LookPath("ssh-keygen"); err != nil {
		t.Skip("ssh-keygen not available")
	}

	ag, pub := testSigningAgent(t)
	dir := t.TempDir()

	socketPath := filepath.Join(dir, "agent.sock")
	ln, err := startAgentSocket(socketPath, ag, testLogger())
	if err != nil {
		t.Fatal(err)
	}
	defer ln.Close()

	pubPath := filepath.Join(dir, "key.pub")
	if err := os.WriteFile(pubPath, ssh.MarshalAuthorizedKey(pub), 0o644); err != nil {
		t.Fatal(err)
	}
	allowedPath := filepath.Join(dir, "allowed_signers")
	authKey := strings.Fields(string(ssh.MarshalAuthorizedKey(pub)))
	if err := os.WriteFile(allowedPath, []byte("msg "+authKey[0]+" "+authKey[1]+"\n"), 0o644); err != nil {
		t.Fatal(err)
	}

	msgPath := filepath.Join(dir, "msg.txt")
	payload := []byte("tree 000000\n\nmessage\n")
	if err := os.WriteFile(msgPath, payload, 0o644); err != nil {
		t.Fatal(err)
	}

	signCmd := exec.Command("ssh-keygen", "-Y", "sign", "-f", pubPath, "-n", "git", msgPath)
	signCmd.Env = append(os.Environ(), "SSH_AUTH_SOCK="+socketPath)
	if out, err := signCmd.CombinedOutput(); err != nil {
		t.Fatalf("ssh-keygen -Y sign via agent failed: %v\n%s", err, out)
	}

	verifyCmd := exec.Command("ssh-keygen", "-Y", "verify", "-n", "git", "-f", allowedPath, "-I", "msg", "-s", msgPath+".sig")
	verifyCmd.Stdin = bytes.NewReader(payload)
	out, err := verifyCmd.CombinedOutput()
	if err != nil {
		t.Fatalf("ssh-keygen -Y verify failed: %v\n%s", err, out)
	}
	if !strings.Contains(string(out), "Good") {
		t.Errorf("unexpected ssh-keygen output: %s", out)
	}
}

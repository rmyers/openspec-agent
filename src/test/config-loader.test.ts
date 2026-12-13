import { describe, it } from "node:test";
import assert from "node:assert";
import { loadConfigFromEnv } from "../config-loader.js";

describe("loadConfigFromEnv", () => {
  it("should throw error when GITHUB_OWNER is missing", () => {
    const env = {
      GITHUB_REPO: "repo",
      MAINTAINERS: "alice,bob",
    } as NodeJS.ProcessEnv;
    assert.throws(
      () => loadConfigFromEnv(env),
      /GITHUB_OWNER environment variable is required/
    );
  });

  it("should throw error when GITHUB_REPO is missing", () => {
    const env = {
      GITHUB_OWNER: "test",
      MAINTAINERS: "alice,bob",
    } as NodeJS.ProcessEnv;
    assert.throws(
      () => loadConfigFromEnv(env),
      /GITHUB_REPO environment variable is required/
    );
  });

  it("should throw error when MAINTAINERS is missing", () => {
    const env = {
      GITHUB_OWNER: "test",
      GITHUB_REPO: "repo",
    } as NodeJS.ProcessEnv;
    assert.throws(
      () => loadConfigFromEnv(env),
      /MAINTAINERS environment variable is required/
    );
  });

  it("should parse valid config with defaults", () => {
    const env = {
      GITHUB_OWNER: "test",
      GITHUB_REPO: "repo",
      MAINTAINERS: "alice,bob,carol",
    } as NodeJS.ProcessEnv;

    const config = loadConfigFromEnv(env);

    assert.strictEqual(config.githubOwner, "test");
    assert.strictEqual(config.githubRepo, "repo");
    assert.deepStrictEqual(config.maintainers, ["alice", "bob", "carol"]);
    assert.strictEqual(config.pollIntervalMs, 60_000);
    assert.strictEqual(config.proxyUrl, "http://proxy:8080");
    assert.strictEqual(config.sessionsDir, ".pi/sessions");
  });

  it("should parse custom POLL_INTERVAL and PROXY_URL", () => {
    const env = {
      GITHUB_OWNER: "test",
      GITHUB_REPO: "repo",
      MAINTAINERS: "alice",
      POLL_INTERVAL: "30000",
      PROXY_URL: "http://custom-proxy:9000",
    } as NodeJS.ProcessEnv;

    const config = loadConfigFromEnv(env);

    assert.strictEqual(config.pollIntervalMs, 30_000);
    assert.strictEqual(config.proxyUrl, "http://custom-proxy:9000");
  });

  it("should trim whitespace from maintainers", () => {
    const env = {
      GITHUB_OWNER: "test",
      GITHUB_REPO: "repo",
      MAINTAINERS: " alice , bob , carol ",
    } as NodeJS.ProcessEnv;

    const config = loadConfigFromEnv(env);

    assert.deepStrictEqual(config.maintainers, ["alice", "bob", "carol"]);
  });

  it("should honor REPO_PATH and SESSIONS_DIR when set", () => {
    const env = {
      GITHUB_OWNER: "test",
      GITHUB_REPO: "repo",
      MAINTAINERS: "alice",
      REPO_PATH: "/app/repo",
      SESSIONS_DIR: "/app/.pi/sessions",
    } as NodeJS.ProcessEnv;

    const config = loadConfigFromEnv(env);

    assert.strictEqual(config.repoPath, "/app/repo");
    assert.strictEqual(config.sessionsDir, "/app/.pi/sessions");
  });

  it("should default repoPath to cwd and sessionsDir to .pi/sessions", () => {
    const env = {
      GITHUB_OWNER: "test",
      GITHUB_REPO: "repo",
      MAINTAINERS: "alice",
    } as NodeJS.ProcessEnv;

    const config = loadConfigFromEnv(env);

    assert.strictEqual(config.repoPath, process.cwd());
    assert.strictEqual(config.sessionsDir, ".pi/sessions");
  });

  it("should parse MODEL_NAME and SMALL_MODEL_NAME when set", () => {
    const env = {
      GITHUB_OWNER: "test",
      GITHUB_REPO: "repo",
      MAINTAINERS: "alice",
      MODEL_NAME: "claude-opus-4-5",
      SMALL_MODEL_NAME: "claude-haiku-4-5",
    } as NodeJS.ProcessEnv;

    const config = loadConfigFromEnv(env);

    assert.strictEqual(config.modelName, "claude-opus-4-5");
    assert.strictEqual(config.smallModelName, "claude-haiku-4-5");
  });

  it("should leave model names undefined when not set", () => {
    const env = {
      GITHUB_OWNER: "test",
      GITHUB_REPO: "repo",
      MAINTAINERS: "alice",
    } as NodeJS.ProcessEnv;

    const config = loadConfigFromEnv(env);

    assert.strictEqual(config.modelName, undefined);
    assert.strictEqual(config.smallModelName, undefined);
  });
});

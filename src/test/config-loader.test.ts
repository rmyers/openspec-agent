import { describe, it } from "node:test";
import assert from "node:assert";
import { loadConfigFromEnv } from "../config-loader.js";

describe("loadConfigFromEnv", () => {
  it("should throw error when REPO_URL is missing", () => {
    const env = { MAINTAINERS: "alice,bob" } as NodeJS.ProcessEnv;
    assert.throws(
      () => loadConfigFromEnv(env),
      /REPO_URL environment variable is required/
    );
  });

  it("should throw error when MAINTAINERS is missing", () => {
    const env = { REPO_URL: "https://github.com/test/repo" } as NodeJS.ProcessEnv;
    assert.throws(
      () => loadConfigFromEnv(env),
      /MAINTAINERS environment variable is required/
    );
  });

  it("should parse valid config with defaults", () => {
    const env = {
      REPO_URL: "https://github.com/test/repo",
      MAINTAINERS: "alice,bob,carol",
    } as NodeJS.ProcessEnv;

    const config = loadConfigFromEnv(env);

    assert.strictEqual(config.repoUrl, "https://github.com/test/repo");
    assert.deepStrictEqual(config.maintainers, ["alice", "bob", "carol"]);
    assert.strictEqual(config.pollIntervalMs, 60_000);
    assert.strictEqual(config.proxyUrl, "http://proxy:8080");
    assert.strictEqual(config.sessionsDir, ".pi/sessions");
  });

  it("should parse custom POLL_INTERVAL and PROXY_URL", () => {
    const env = {
      REPO_URL: "https://github.com/test/repo",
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
      REPO_URL: "https://github.com/test/repo",
      MAINTAINERS: " alice , bob , carol ",
    } as NodeJS.ProcessEnv;

    const config = loadConfigFromEnv(env);

    assert.deepStrictEqual(config.maintainers, ["alice", "bob", "carol"]);
  });
});

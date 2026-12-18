import { describe, it } from "node:test";
import assert from "node:assert";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { config } from "dotenv";
import { resolve } from "path";
import type { ExtensionAPI, ExtensionFactory } from "@earendil-works/pi-coding-agent";
import {
  buildIssueAttributionHeaders,
  buildStageCompactionInstructions,
  buildGhApiArgs,
  createAttributionExtensionFactory,
  readBranchEvidence,
} from "../agent.js";

// Load .env file for tests
config({ path: resolve(process.cwd(), ".env") });

describe("Agent", () => {
  describe("Issue Polling", () => {
    it("should fetch issues with agent labels", async () => {
      // Mock the gh CLI response
      const mockIssues = [
        {
          number: 1,
          title: "Test Issue",
          body: "Test body",
          labels: ["agent:propose"],
          comments: [],
        },
      ];

      // TODO: Implement actual test with mocked execSync
      assert.strictEqual(mockIssues.length, 1);
    });

    it("should filter issues by maintainer", () => {
      const issues = [
        {
          number: 1,
          title: "Test Issue",
          body: "Test body",
          labels: ["agent:propose"],
          comments: [],
        },
        {
          number: 2,
          title: "Another Issue",
          body: "Another body",
          labels: ["bug"],
          comments: [],
        },
      ];

      // TODO: Test filterByMaintainer logic
      assert.strictEqual(issues.length, 2);
    });
  });

  describe("Branch Management", () => {
    it("should create branch with correct naming convention", () => {
      const issueNumber = 42;
      const expectedBranch = `issue-${issueNumber}`;
      assert.strictEqual(expectedBranch, "issue-42");
    });

    it("should detect existing branches", () => {
      // TODO: Test branchExists logic
      assert.ok(true);
    });
  });

  describe("Configuration", () => {
    it("should use environment variables for configuration", () => {
      // Set defaults if not in .env file
      process.env.GITHUB_OWNER = process.env.GITHUB_OWNER || "test";
      process.env.GITHUB_REPO = process.env.GITHUB_REPO || "test-repo";
      process.env.MAINTAINERS = process.env.MAINTAINERS || "testuser1,testuser2";
      process.env.POLL_INTERVAL = process.env.POLL_INTERVAL || "1000";
      process.env.PROXY_URL = process.env.PROXY_URL || "http://localhost:8080";

      assert.ok(process.env.GITHUB_OWNER);
      assert.ok(process.env.GITHUB_REPO);
      assert.ok(process.env.MAINTAINERS);
      assert.ok(process.env.POLL_INTERVAL);
      assert.ok(process.env.PROXY_URL);
    });

    it("should create agent with default config", () => {
      // TODO: Test createAgent function
      assert.ok(true);
    });
  });
});

describe("buildIssueAttributionHeaders", () => {
  it("builds the X-Issue-Number header for an issue", () => {
    assert.deepStrictEqual(buildIssueAttributionHeaders(42), {
      "X-Issue-Number": "42",
    });
  });

  it("stringifies the issue number", () => {
    assert.strictEqual(buildIssueAttributionHeaders(7)["X-Issue-Number"], "7");
  });
});

describe("buildGhApiArgs", () => {
  it("builds a plain GET call against the proxy URL", () => {
    assert.deepStrictEqual(
      buildGhApiArgs("http://proxy:8080", "/repos/o/r/issues"),
      ["api", "http://proxy:8080/repos/o/r/issues"]
    );
  });

  it("strips trailing slashes from the proxy URL", () => {
    assert.deepStrictEqual(
      buildGhApiArgs("http://proxy:8080///", "/repos/o/r"),
      ["api", "http://proxy:8080/repos/o/r"]
    );
  });

  it("adds method and stdin input for POST calls", () => {
    assert.deepStrictEqual(
      buildGhApiArgs("http://proxy:8080", "/repos/o/r/issues/1/comments", {
        method: "POST",
        input: { body: "hi" },
      }),
      [
        "api",
        "-X",
        "POST",
        "--input",
        "-",
        "http://proxy:8080/repos/o/r/issues/1/comments",
      ]
    );
  });

  it("omits -X for GET even when a method is given", () => {
    assert.deepStrictEqual(
      buildGhApiArgs("http://proxy:8080", "/repos/o/r", { method: "GET" }),
      ["api", "http://proxy:8080/repos/o/r"]
    );
  });

  it("adds issue attribution headers when an issue number is given", () => {
    assert.deepStrictEqual(
      buildGhApiArgs("http://proxy:8080", "/repos/o/r", { issueNumber: 42 }),
      ["api", "-H", "X-Issue-Number: 42", "http://proxy:8080/repos/o/r"]
    );
  });
});

describe("readBranchEvidence", () => {
  function makeTestRepo(): { repoDir: string; cleanup: () => void } {
    const root = mkdtempSync(join(tmpdir(), "openspec-agent-branch-"));
    const repoDir = join(root, "repo");
    const remoteDir = join(root, "remote.git");
    mkdirSync(repoDir);
    const git = (args: string[], cwd: string = repoDir): string =>
      execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] }).trim();
    git(["init", repoDir]);
    git(["config", "user.name", "test"]);
    git(["config", "user.email", "test@example.com"]);
    git(["commit", "--allow-empty", "-m", "init"]);
    git(["init", "--bare", remoteDir]);
    git(["remote", "add", "origin", remoteDir]);
    return { repoDir, cleanup: () => rmSync(root, { recursive: true, force: true }) };
  }

  it("captures local and remote shas", () => {
    const { repoDir, cleanup } = makeTestRepo();
    try {
      const current = execFileSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], {
        cwd: repoDir,
        encoding: "utf8",
        stdio: ["pipe", "pipe", "pipe"],
      }).trim();
      execFileSync("git", ["checkout", "-b", "issue-42"], { cwd: repoDir, stdio: "pipe" });
      writeFileSync(join(repoDir, "notes.md"), "issue 42\n", "utf8");
      execFileSync("git", ["add", "-A"], { cwd: repoDir, stdio: "pipe" });
      execFileSync("git", ["commit", "-m", "add proposal artifacts"], {
        cwd: repoDir,
        stdio: "pipe",
      });
      execFileSync("git", ["push", "-u", "origin", "issue-42"], {
        cwd: repoDir,
        stdio: "pipe",
      });
      execFileSync("git", ["checkout", current], { cwd: repoDir, stdio: "pipe" });

      const expectedSha = execFileSync(
        "git",
        ["rev-parse", "refs/heads/issue-42"],
        { cwd: repoDir, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] }
      ).trim();

      const evidence = readBranchEvidence(repoDir, 42);
      assert.deepStrictEqual(evidence, {
        exists: true,
        localSha: expectedSha,
        remoteSha: expectedSha,
      });
    } finally {
      cleanup();
    }
  });

  it("falls back to the remote-tracking ref when the local branch is gone", () => {
    const { repoDir, cleanup } = makeTestRepo();
    try {
      const current = execFileSync(
        "git",
        ["rev-parse", "--abbrev-ref", "HEAD"],
        { cwd: repoDir, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] }
      ).trim();
      execFileSync("git", ["checkout", "-b", "issue-42"], { cwd: repoDir, stdio: "pipe" });
      writeFileSync(join(repoDir, "notes.md"), "issue 42\n", "utf8");
      execFileSync("git", ["add", "-A"], { cwd: repoDir, stdio: "pipe" });
      execFileSync("git", ["commit", "-m", "implementation work"], {
        cwd: repoDir,
        stdio: "pipe",
      });
      execFileSync("git", ["push", "-u", "origin", "issue-42"], {
        cwd: repoDir,
        stdio: "pipe",
      });
      execFileSync("git", ["checkout", current], { cwd: repoDir, stdio: "pipe" });
      execFileSync("git", ["branch", "-D", "issue-42"], { cwd: repoDir, stdio: "pipe" });

      const evidence = readBranchEvidence(repoDir, 42);
      assert.strictEqual(evidence.exists, true);
      assert.strictEqual(evidence.localSha, null);
      assert.ok(evidence.remoteSha);
    } finally {
      cleanup();
    }
  });

  it("reports missing branches", () => {
    const { repoDir, cleanup } = makeTestRepo();
    try {
      const evidence = readBranchEvidence(repoDir, 99);
      assert.deepStrictEqual(evidence, {
        exists: false,
        localSha: null,
        remoteSha: null,
      });
    } finally {
      cleanup();
    }
  });
});

describe("agent.ts destructive-action boundary", () => {
  it("performs no branch or session deletion itself", () => {
    // Post-merge cleanup is manager-owned: TypeScript gathers deterministic
    // evidence only and the manager decides every action. The source must
    // carry no raw branch or session deletion actions and no detection or
    // transition logic.
    const source = readFileSync(
      new URL("../../src/agent.ts", import.meta.url),
      "utf8"
    );
    assert.ok(!source.includes("branch -D"), "agent.ts must not delete branches");
    assert.ok(
      !source.includes("rm -rf"),
      "agent.ts must not delete session directories via the shell"
    );
    assert.ok(
      !source.includes("rmSync"),
      "agent.ts must not delete session directories via fs"
    );
    assert.ok(
      !source.includes("cleanupAfterMerge"),
      "the TS-side cleanup path is gone: the manager owns post-merge cleanup"
    );
    assert.ok(
      !source.includes("detectCleanupTargets"),
      "agent.ts gathers evidence only — no cleanup detection logic"
    );
    assert.ok(
      !source.includes("cleanupTargets"),
      "agent.ts computes no cleanup targets — the manager decides them from the evidence comparison"
    );
  });
});

describe("createAttributionExtensionFactory", () => {
  function captureHeaders(factory: ExtensionFactory): Record<string, string> {
    const headers: Record<string, string> = {};
    const handlers: Record<string, (event: { headers: Record<string, string> }) => void> = {};
    const pi = {
      on: (event: string, handler: (event: { headers: Record<string, string> }) => void) => {
        handlers[event] = handler;
      },
    } as unknown as ExtensionAPI;
    factory(pi);
    const handler = handlers["before_provider_headers"];
    if (handler) {
      handler({ headers });
    }
    return headers;
  }

  it("tags worker session requests with the issue number", () => {
    const headers = captureHeaders(createAttributionExtensionFactory(42));
    assert.deepStrictEqual(headers, { "X-Issue-Number": "42" });
  });

  it("tags each worker session with its own issue number", () => {
    assert.deepStrictEqual(
      captureHeaders(createAttributionExtensionFactory(43)),
      { "X-Issue-Number": "43" }
    );
  });

  it("leaves manager session requests unattributed", () => {
    // The manager session is created without an attribution extension, so no
    // before_provider_headers handler ever assigns X-Issue-Number.
    const headers = captureHeaders(() => {});
    assert.deepStrictEqual(headers, {});
    assert.strictEqual(headers["X-Issue-Number"], undefined);
  });
});

describe("buildStageCompactionInstructions", () => {
  it("returns propose-stage instructions covering the change, decisions, and task outline", () => {
    const instructions = buildStageCompactionInstructions("propose");
    assert.ok(instructions.includes("change created"));
    assert.ok(instructions.includes("design decisions"));
    assert.ok(instructions.includes("task outline"));
  });

  it("returns apply-stage instructions covering tasks, files, branch/PR state, and remaining work", () => {
    const instructions = buildStageCompactionInstructions("apply");
    assert.ok(instructions.includes("tasks"));
    assert.ok(instructions.includes("files changed"));
    assert.ok(instructions.includes("branch and PR state"));
    assert.ok(instructions.includes("remaining work"));
  });

  it("returns distinct instructions per stage", () => {
    assert.notStrictEqual(
      buildStageCompactionInstructions("propose"),
      buildStageCompactionInstructions("apply")
    );
  });

  it("returns a non-empty string for every stage", () => {
    for (const stage of ["propose", "apply"] as const) {
      assert.ok(buildStageCompactionInstructions(stage).length > 0);
    }
  });
});

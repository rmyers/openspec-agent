import { describe, it } from "node:test";
import assert from "node:assert";
import { config } from "dotenv";
import { resolve } from "path";
import { buildIssueAttributionHeaders } from "../agent.js";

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

  describe("State Tracking", () => {
    it("should parse agent-status from commit message", () => {
      const commitMessage = "agent-status: proposed";
      const match = commitMessage.match(/agent-status:\s*([a-z-]+?)(?:-(\d+))?$/);

      assert.ok(match);
      assert.strictEqual(match![1], "proposed");
    });

    it("should parse task number from commit message", () => {
      const commitMessage = "agent-status: applied-task-3";
      const match = commitMessage.match(/agent-status:\s*([a-z-]+?)(?:-(\d+))?$/);

      assert.ok(match);
      assert.strictEqual(match![1], "applied-task");
      assert.strictEqual(match![2], "3");
    });

    it("should handle states without task numbers", () => {
      const commitMessage = "agent-status: pr-ready";
      const match = commitMessage.match(/agent-status:\s*([a-z-]+?)(?:-(\d+))?$/);

      assert.ok(match);
      assert.strictEqual(match![1], "pr-ready");
      assert.strictEqual(match![2], undefined);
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

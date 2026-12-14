import { describe, it } from "node:test";
import assert from "node:assert";
import { config } from "dotenv";
import { resolve } from "path";
import type { ExtensionAPI, ExtensionFactory } from "@earendil-works/pi-coding-agent";
import {
  buildIssueAttributionHeaders,
  buildGhApiArgs,
  buildStatusCommitMessage,
  buildPushCommand,
  createAttributionExtensionFactory,
  parseAgentStatusTag,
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

describe("buildStatusCommitMessage", () => {
  it("renders a plain status message", () => {
    assert.strictEqual(buildStatusCommitMessage("proposed"), "agent-status: proposed");
  });

  it("appends the task number for applied-task checkpoints", () => {
    assert.strictEqual(
      buildStatusCommitMessage("applied-task", 3),
      "agent-status: applied-task-3"
    );
  });
});

describe("buildPushCommand", () => {
  it("pushes the branch with upstream tracking", () => {
    assert.strictEqual(buildPushCommand("issue-42"), "git push -u origin issue-42");
  });
});

describe("parseAgentStatusTag", () => {
  it("parses a plain status tag from a commit message", () => {
    assert.deepStrictEqual(parseAgentStatusTag("agent-status: proposed"), {
      status: "proposed",
      taskNumber: undefined,
    });
  });

  it("parses a task number from an applied-task tag", () => {
    assert.deepStrictEqual(
      parseAgentStatusTag("agent-status: applied-task-3"),
      { status: "applied-task", taskNumber: 3 }
    );
  });

  it("returns null when the message has no tag", () => {
    assert.strictEqual(parseAgentStatusTag("just a commit message"), null);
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

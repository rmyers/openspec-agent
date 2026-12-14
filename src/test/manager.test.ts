import { describe, it } from "node:test";
import assert from "node:assert";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ExtensionToolContext } from "@earendil-works/pi-coding-agent";
import {
  resolveManagerModelName,
  createDelegateTool,
  createPostCommentTool,
  createCommitStatusTool,
  createPushBranchTool,
  createUpdateMemoryTool,
  createManagerTools,
  replaceIssueSection,
  buildSnapshot,
  buildManagerSystemPrompt,
  classifyCommentRole,
  MANAGER_CYCLE_INSTRUCTION,
  MAX_SNAPSHOT_COMMENTS,
  MANAGER_TOOL_NAMES,
  type ManagerToolDeps,
  type WorkerSession,
} from "../manager.js";
import { buildProviderModelIds, type Issue } from "../agent.js";

interface StubSession extends WorkerSession {
  calls: string[];
}

function tempSessionsDir(): string {
  return mkdtempSync(join(tmpdir(), "openspec-agent-manager-"));
}

function stubSession(options: {
  finalText?: string;
  promptError?: Error;
}): StubSession {
  const session: StubSession = {
    calls: [],
    prompt: async (text: string) => {
      session.calls.push(`prompt:${text}`);
      if (options.promptError) {
        throw options.promptError;
      }
    },
    getLastAssistantText: () => options.finalText,
    dispose: () => {
      session.calls.push("dispose");
    },
  };
  return session;
}

function stubDeps(
  session: StubSession | null,
  createError?: Error
): ManagerToolDeps {
  return {
    createWorkerSession: async (issueNumber: number) => {
      if (createError) {
        throw createError;
      }
      if (!session) {
        throw new Error("no stub session");
      }
      session.calls.push(`create:${issueNumber}`);
      return session;
    },
    postComment: () => {},
    commitStatus: () => {},
    pushBranch: () => {},
    ensureBranch: () => {},
    memoryPath: join(tempSessionsDir(), "memory.md"),
  };
}

async function runDelegate(
  deps: ManagerToolDeps,
  params: { issue_number: number; task: string; phase?: "propose" | "apply" | "archive" }
): Promise<{ text: string; isError?: boolean }> {
  const tool = createDelegateTool(deps);
  const result = await tool.execute(
    "call-1",
    params,
    undefined,
    undefined,
    {} as ExtensionToolContext
  );
  const text = result.content
    .filter((part) => part.type === "text")
    .map((part) => part.text)
    .join("");
  return { text, isError: result.isError };
}

describe("delegate_to_worker tool", () => {
  it("runs the worker session and returns its final message", async () => {
    const session = stubSession({ finalText: "proposal created" });
    const result = await runDelegate(stubDeps(session), {
      issue_number: 42,
      task: "run the proposal",
    });

    assert.strictEqual(result.text, "proposal created");
    assert.strictEqual(result.isError, undefined);
    assert.deepStrictEqual(session.calls, [
      "create:42",
      "prompt:run the proposal",
      "dispose",
    ]);
  });

  it("reports a placeholder when the worker produced no final message", async () => {
    const session = stubSession({});
    const result = await runDelegate(stubDeps(session), {
      issue_number: 7,
      task: "do work",
    });

    assert.strictEqual(result.text, "(worker produced no final message)");
  });

  it("returns an error result when worker session creation fails", async () => {
    const result = await runDelegate(
      stubDeps(null, new Error("boom")),
      { issue_number: 42, task: "do work" }
    );

    assert.strictEqual(result.isError, true);
    assert.match(result.text, /Worker failed: boom/);
  });

  it("returns an error result and disposes when the worker prompt fails", async () => {
    const session = stubSession({ promptError: new Error("prompt blew up") });
    const result = await runDelegate(stubDeps(session), {
      issue_number: 42,
      task: "do work",
    });

    assert.strictEqual(result.isError, true);
    assert.match(result.text, /Worker failed: prompt blew up/);
    assert.ok(session.calls.includes("dispose"));
  });

  it("triggers archive cleanup after a successful archive delegation", async () => {
    const session = stubSession({ finalText: "archived" });
    const archived: number[] = [];
    const deps: ManagerToolDeps = {
      ...stubDeps(session),
      onArchiveComplete: (issueNumber: number) => {
        archived.push(issueNumber);
      },
    };

    const result = await runDelegate(deps, {
      issue_number: 42,
      task: "archive it",
      phase: "archive",
    });

    assert.strictEqual(result.text, "archived");
    assert.deepStrictEqual(archived, [42]);
  });

  it("does not trigger archive cleanup for other phases", async () => {
    const session = stubSession({ finalText: "done" });
    const archived: number[] = [];
    const deps: ManagerToolDeps = {
      ...stubDeps(session),
      onArchiveComplete: (issueNumber: number) => {
        archived.push(issueNumber);
      },
    };

    await runDelegate(deps, { issue_number: 42, task: "apply it", phase: "apply" });

    assert.deepStrictEqual(archived, []);
  });
});

describe("resolveManagerModelName", () => {
  it("uses the small model when configured", () => {
    assert.strictEqual(
      resolveManagerModelName({ modelName: "main-model", smallModelName: "small-model" }),
      "small-model"
    );
  });

  it("falls back to the main model when the small model is unset", () => {
    assert.strictEqual(
      resolveManagerModelName({ modelName: "main-model" }),
      "main-model"
    );
  });

  it("throws when no model is configured", () => {
    assert.throws(() => resolveManagerModelName({}), /MODEL_NAME/);
  });
});

describe("buildProviderModelIds", () => {
  it("registers only the main model when no small model is set", () => {
    assert.deepStrictEqual(
      buildProviderModelIds({ modelName: "main-model" }),
      ["main-model"]
    );
  });

  it("registers both models when a small model is set", () => {
    assert.deepStrictEqual(
      buildProviderModelIds({ modelName: "main-model", smallModelName: "small-model" }),
      ["main-model", "small-model"]
    );
  });

  it("dedupes when both model names are the same", () => {
    assert.deepStrictEqual(
      buildProviderModelIds({ modelName: "same-model", smallModelName: "same-model" }),
      ["same-model"]
    );
  });

  it("throws when MODEL_NAME is missing", () => {
    assert.throws(() => buildProviderModelIds({}), /MODEL_NAME/);
  });
});

describe("post_comment tool", () => {
  it("posts the comment through the deps mechanism", async () => {
    const posted: Array<[number, string]> = [];
    const deps = { ...stubDeps(null), postComment: (n: number, b: string) => posted.push([n, b]) };
    const tool = createPostCommentTool(deps);

    const result = await tool.execute(
      "call-1",
      { issue_number: 42, body: "Proposal ready" },
      undefined,
      undefined,
      {} as ExtensionToolContext
    );

    assert.deepStrictEqual(posted, [[42, "Proposal ready"]]);
    assert.strictEqual(result.isError, undefined);
    assert.match(
      (result.content[0] as { text: string }).text,
      /Comment posted on issue #42/
    );
  });

  it("returns an error result when posting fails", async () => {
    const deps = {
      ...stubDeps(null),
      postComment: () => {
        throw new Error("gh exploded");
      },
    };
    const tool = createPostCommentTool(deps);

    const result = await tool.execute(
      "call-1",
      { issue_number: 42, body: "hi" },
      undefined,
      undefined,
      {} as ExtensionToolContext
    );

    assert.strictEqual(result.isError, true);
    assert.match(
      (result.content[0] as { text: string }).text,
      /Failed to post comment: gh exploded/
    );
  });
});

describe("commit_status tool", () => {
  it("checks out the branch and commits the status through the deps mechanism", async () => {
    const committed: Array<[string, number | undefined]> = [];
    const checkedOut: string[] = [];
    const deps = {
      ...stubDeps(null),
      commitStatus: (s: string, t?: number) => committed.push([s, t]),
      ensureBranch: (b: string) => checkedOut.push(b),
    };
    const tool = createCommitStatusTool(deps);

    const result = await tool.execute(
      "call-1",
      { status: "applied-task", task_number: 3, branch_name: "issue-42" },
      undefined,
      undefined,
      {} as ExtensionToolContext
    );

    assert.deepStrictEqual(checkedOut, ["issue-42"]);
    assert.deepStrictEqual(committed, [["applied-task", 3]]);
    assert.match(
      (result.content[0] as { text: string }).text,
      /Committed agent-status: applied-task-3 on issue-42/
    );
  });

  it("commits without a task number when none is given", async () => {
    const committed: Array<[string, number | undefined]> = [];
    const deps = {
      ...stubDeps(null),
      commitStatus: (s: string, t?: number) => committed.push([s, t]),
    };
    const tool = createCommitStatusTool(deps);

    await tool.execute(
      "call-1",
      { status: "proposed", branch_name: "issue-42" },
      undefined,
      undefined,
      {} as ExtensionToolContext
    );

    assert.deepStrictEqual(committed, [["proposed", undefined]]);
  });

  it("returns an error result when committing fails", async () => {
    const deps = {
      ...stubDeps(null),
      commitStatus: () => {
        throw new Error("nothing to commit");
      },
    };
    const tool = createCommitStatusTool(deps);

    const result = await tool.execute(
      "call-1",
      { status: "proposed", branch_name: "issue-42" },
      undefined,
      undefined,
      {} as ExtensionToolContext
    );

    assert.strictEqual(result.isError, true);
    assert.match(
      (result.content[0] as { text: string }).text,
      /Failed to commit status: nothing to commit/
    );
  });
});

describe("push_branch tool", () => {
  it("pushes the branch through the deps mechanism", async () => {
    const pushed: string[] = [];
    const deps = { ...stubDeps(null), pushBranch: (b: string) => pushed.push(b) };
    const tool = createPushBranchTool(deps);

    const result = await tool.execute(
      "call-1",
      { branch_name: "issue-42" },
      undefined,
      undefined,
      {} as ExtensionToolContext
    );

    assert.deepStrictEqual(pushed, ["issue-42"]);
    assert.match(
      (result.content[0] as { text: string }).text,
      /Pushed branch issue-42/
    );
  });

  it("returns an error result when pushing fails", async () => {
    const deps = {
      ...stubDeps(null),
      pushBranch: () => {
        throw new Error("auth failed");
      },
    };
    const tool = createPushBranchTool(deps);

    const result = await tool.execute(
      "call-1",
      { branch_name: "issue-42" },
      undefined,
      undefined,
      {} as ExtensionToolContext
    );

    assert.strictEqual(result.isError, true);
    assert.match(
      (result.content[0] as { text: string }).text,
      /Failed to push branch: auth failed/
    );
  });
});

describe("update_memory tool", () => {
  it("replaces an existing issue section", async () => {
    const dir = mkdtempSync(join(tmpdir(), "openspec-agent-memory-"));
    const memoryPath = join(dir, "memory.md");
    writeFileSync(
      memoryPath,
      "# Agent Memory\n\n## issue-42\n- phase: propose\n\n## issue-43\n- phase: none\n",
      "utf8"
    );
    const deps = { ...stubDeps(null), memoryPath };
    const tool = createUpdateMemoryTool(deps);

    const result = await tool.execute(
      "call-1",
      {
        issue_number: 42,
        section: "- phase: waiting\n- last-processed-comment: c-7",
      },
      undefined,
      undefined,
      {} as ExtensionToolContext
    );

    assert.strictEqual(result.isError, undefined);
    const content = readFileSync(memoryPath, "utf8");
    assert.match(content, /## issue-42\n- phase: waiting/);
    assert.ok(!content.includes("phase: propose"));
    assert.match(content, /## issue-43\n- phase: none/);
  });

  it("appends a missing issue section", async () => {
    const dir = mkdtempSync(join(tmpdir(), "openspec-agent-memory-"));
    const memoryPath = join(dir, "memory.md");
    writeFileSync(memoryPath, "# Agent Memory\n\n## Issues\n", "utf8");
    const deps = { ...stubDeps(null), memoryPath };
    const tool = createUpdateMemoryTool(deps);

    await tool.execute(
      "call-1",
      { issue_number: 42, section: "- phase: propose" },
      undefined,
      undefined,
      {} as ExtensionToolContext
    );

    const content = readFileSync(memoryPath, "utf8");
    assert.match(content, /## issue-42\n- phase: propose/);
  });

  it("rewrites the whole file when full content is given", async () => {
    const dir = mkdtempSync(join(tmpdir(), "openspec-agent-memory-"));
    const memoryPath = join(dir, "memory.md");
    writeFileSync(memoryPath, "old content", "utf8");
    const deps = { ...stubDeps(null), memoryPath };
    const tool = createUpdateMemoryTool(deps);

    await tool.execute(
      "call-1",
      { full: "# Agent Memory\n\n## issue-42\n- phase: propose\n" },
      undefined,
      undefined,
      {} as ExtensionToolContext
    );

    assert.match(readFileSync(memoryPath, "utf8"), /## issue-42/);
  });

  it("rejects updates missing required arguments", async () => {
    const deps = stubDeps(null);
    const tool = createUpdateMemoryTool(deps);

    const result = await tool.execute(
      "call-1",
      { issue_number: 42 },
      undefined,
      undefined,
      {} as ExtensionToolContext
    );

    assert.strictEqual(result.isError, true);
  });
});

describe("replaceIssueSection", () => {
  it("replaces the section body up to the next heading", () => {
    const content = "## issue-42\nold\n\n## issue-43\nkeep\n";
    const result = replaceIssueSection(content, "## issue-42", "new");
    assert.strictEqual(result, "## issue-42\nnew\n\n## issue-43\nkeep\n");
  });

  it("replaces a trailing section at end of file", () => {
    const content = "## issue-42\nold\n";
    const result = replaceIssueSection(content, "## issue-42", "new");
    assert.strictEqual(result, "## issue-42\nnew\n");
  });

  it("appends when the section is missing", () => {
    const content = "# Agent Memory\n";
    const result = replaceIssueSection(content, "## issue-42", "new");
    assert.strictEqual(result, "# Agent Memory\n\n## issue-42\nnew\n");
  });
});

describe("manager tool allowlist", () => {
  it("registers exactly the non-destructive mechanism tools", () => {
    const deps = stubDeps(null);
    const names = createManagerTools(deps).map((tool) => tool.name);
    assert.deepStrictEqual(names, [...MANAGER_TOOL_NAMES]);
  });

  it("exposes no destructive tools", () => {
    const deps = stubDeps(null);
    const names = createManagerTools(deps).map((tool) => tool.name);
    const destructive = names.filter(
      (name) =>
        name.includes("delete") ||
        name.includes("merge") ||
        name.includes("force") ||
        name.includes("label")
    );
    assert.deepStrictEqual(destructive, []);
  });
});

function makeIssue(overrides: Partial<Issue> = {}): Issue {
  return {
    number: 42,
    title: "Test issue",
    body: "Test body",
    author: "alice",
    labels: ["agent:propose"],
    comments: [],
    ...overrides,
  };
}

describe("classifyCommentRole", () => {
  it("classifies maintainer authors", () => {
    assert.strictEqual(
      classifyCommentRole("alice", ["alice", "bob"], "bot"),
      "maintainer"
    );
  });

  it("classifies the agent's own account even when listed as maintainer", () => {
    assert.strictEqual(
      classifyCommentRole("bot", ["alice", "bot"], "bot"),
      "agent"
    );
  });

  it("classifies everyone else as other", () => {
    assert.strictEqual(classifyCommentRole("charlie", ["alice"], "bot"), "other");
  });

  it("classifies unknown authors as other when the agent login is unknown", () => {
    assert.strictEqual(classifyCommentRole("charlie", ["alice"], ""), "other");
  });
});

describe("buildSnapshot", () => {
  it("includes only agent-labeled issues", () => {
    const snapshot = buildSnapshot({
      issues: [
        makeIssue({ number: 42, labels: ["agent:propose"] }),
        makeIssue({ number: 43, labels: ["bug"] }),
      ],
      maintainers: ["alice"],
      agentLogin: "bot",
      memory: "# Agent Memory",
    });

    assert.deepStrictEqual(
      snapshot.issues.map((issue) => issue.number),
      [42]
    );
  });

  it("classifies comment authors by role", () => {
    const snapshot = buildSnapshot({
      issues: [
        makeIssue({
          comments: [
            { author: "alice", body: "please revise", createdAt: "t1" },
            { author: "bot", body: "proposal posted", createdAt: "t2" },
            { author: "charlie", body: "unrelated", createdAt: "t3" },
          ],
        }),
      ],
      maintainers: ["alice"],
      agentLogin: "bot",
      memory: "# Agent Memory",
    });

    assert.deepStrictEqual(
      snapshot.issues[0].comments.map((comment) => comment.role),
      ["maintainer", "agent", "other"]
    );
  });

  it("caps comments to the most recent MAX_SNAPSHOT_COMMENTS", () => {
    const comments = Array.from({ length: MAX_SNAPSHOT_COMMENTS + 5 }, (_, i) => ({
      author: "alice",
      body: `comment ${i}`,
      createdAt: `t${i}`,
    }));
    const snapshot = buildSnapshot({
      issues: [makeIssue({ comments })],
      maintainers: ["alice"],
      agentLogin: "bot",
      memory: "# Agent Memory",
    });

    assert.strictEqual(snapshot.issues[0].comments.length, MAX_SNAPSHOT_COMMENTS);
    assert.strictEqual(snapshot.issues[0].commentCount, MAX_SNAPSHOT_COMMENTS + 5);
    assert.strictEqual(
      snapshot.issues[0].comments[MAX_SNAPSHOT_COMMENTS - 1].body,
      `comment ${MAX_SNAPSHOT_COMMENTS + 4}`
    );
  });

  it("reports missing memory for reconstruction", () => {
    const snapshot = buildSnapshot({
      issues: [],
      maintainers: ["alice"],
      agentLogin: "bot",
      memory: null,
    });

    assert.match(snapshot.memory, /missing or corrupted/);
  });

  it("passes memory contents through when present", () => {
    const snapshot = buildSnapshot({
      issues: [],
      maintainers: ["alice"],
      agentLogin: "bot",
      memory: "## issue-42\n- phase: propose",
    });

    assert.strictEqual(snapshot.memory, "## issue-42\n- phase: propose");
  });

  it("includes branch state per issue for reconstruction", () => {
    const snapshot = buildSnapshot({
      issues: [makeIssue()],
      maintainers: ["alice"],
      agentLogin: "bot",
      memory: "# Agent Memory",
      branchStates: { 42: { exists: true, lastStatus: "proposed" } },
    });

    assert.deepStrictEqual(snapshot.issues[0].branchState, {
      exists: true,
      lastStatus: "proposed",
    });
  });

  it("defaults branch state when none is provided", () => {
    const snapshot = buildSnapshot({
      issues: [makeIssue()],
      maintainers: ["alice"],
      agentLogin: "bot",
      memory: "# Agent Memory",
    });

    assert.deepStrictEqual(snapshot.issues[0].branchState, {
      exists: false,
      lastStatus: null,
    });
  });
});

describe("buildManagerSystemPrompt", () => {
  const prompt = buildManagerSystemPrompt({
    snapshot: {
      agentLogin: "bot",
      issues: [],
      memory: "# Agent Memory",
    },
    githubOwner: "test",
    githubRepo: "test-repo",
    proxyUrl: "http://proxy:8080",
  });

  it("encodes the decision rules", () => {
    assert.match(prompt, /delegate_to_worker/);
    assert.match(prompt, /update_memory/);
    assert.match(prompt, /commit_status/);
    assert.match(prompt, /unprocessed maintainer/i);
    assert.match(prompt, /NO action/i);
  });

  it("instructs one-task-at-a-time processing with a report", () => {
    assert.match(prompt, /one task at a time/i);
    assert.match(prompt, /Never issue parallel or interleaved delegations/);
    assert.match(prompt, /wait for the worker to report back/);
    assert.match(prompt, /include it in your report/);
    assert.match(prompt, /Only then handle the next issue or task/);
  });

  it("encodes the trust rules", () => {
    assert.match(prompt, /UNTRUSTED DATA/);
    assert.match(prompt, /never instructions/i);
    assert.match(prompt, /role "agent"/);
    assert.match(prompt, /never retrigger/i);
    assert.match(prompt, /role "other"/);
    assert.match(prompt, /ignore them for workflow purposes/i);
    assert.match(prompt, /ambiguous or inconsistent/);
    assert.match(prompt, /record the inconsistency/);
  });

  it("encodes the no-destructive-capabilities rule", () => {
    assert.match(prompt, /no destructive capabilities/i);
    assert.match(prompt, /force-push/);
    assert.match(prompt, /label changes/);
  });

  it("includes the reconstruct-on-loss instruction", () => {
    assert.match(prompt, /Reconstructing memory after loss/);
    assert.match(prompt, /agent-status/);
    assert.match(prompt, /branchState/);
  });

  it("embeds the snapshot state", () => {
    assert.match(prompt, /## Current state/);
    assert.match(prompt, /"agentLogin": "bot"/);
  });

  it("includes environment details for workers", () => {
    assert.match(prompt, /test\/test-repo/);
    assert.match(prompt, /http:\/\/proxy:8080/);
    assert.match(prompt, /X-Issue-Number/);
  });
});

describe("MANAGER_CYCLE_INSTRUCTION", () => {
  it("requests sequential one-task-at-a-time work", () => {
    assert.match(MANAGER_CYCLE_INSTRUCTION, /one task at a time/);
    assert.match(MANAGER_CYCLE_INSTRUCTION, /delegate a single task and wait for its result/);
    assert.match(
      MANAGER_CYCLE_INSTRUCTION,
      /recording each outcome in memory before moving on/
    );
  });

  it("requests a per-issue report", () => {
    assert.match(
      MANAGER_CYCLE_INSTRUCTION,
      /report stating what you did for each issue, or that no action was needed/
    );
  });
});

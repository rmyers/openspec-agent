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
  MANAGER_TOOL_NAMES,
  type ManagerToolDeps,
  type WorkerSession,
} from "../manager.js";
import { buildProviderModelIds } from "../agent.js";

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
  it("commits the status through the deps mechanism", async () => {
    const committed: Array<[string, number | undefined]> = [];
    const deps = {
      ...stubDeps(null),
      commitStatus: (s: string, t?: number) => committed.push([s, t]),
    };
    const tool = createCommitStatusTool(deps);

    const result = await tool.execute(
      "call-1",
      { status: "applied-task", task_number: 3 },
      undefined,
      undefined,
      {} as ExtensionToolContext
    );

    assert.deepStrictEqual(committed, [["applied-task", 3]]);
    assert.match(
      (result.content[0] as { text: string }).text,
      /Committed agent-status: applied-task-3/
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
      { status: "proposed" },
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
      { status: "proposed" },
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

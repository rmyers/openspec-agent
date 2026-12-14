import { describe, it } from "node:test";
import assert from "node:assert";
import type { ExtensionToolContext } from "@earendil-works/pi-coding-agent";
import {
  resolveManagerModelName,
  createDelegateTool,
  type ManagerToolDeps,
  type WorkerSession,
} from "../manager.js";
import { buildProviderModelIds } from "../agent.js";

interface StubSession extends WorkerSession {
  calls: string[];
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

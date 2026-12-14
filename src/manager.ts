import { Type } from "typebox";
import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import { AgentConfig } from "./config.js";

export function resolveManagerModelName(
  config: Pick<AgentConfig, "modelName" | "smallModelName">
): string {
  if (!config.modelName) {
    throw new Error(
      "MODEL_NAME environment variable is required to run Pi SDK sessions"
    );
  }
  return config.smallModelName ?? config.modelName;
}

export interface WorkerSession {
  prompt(text: string): Promise<void>;
  getLastAssistantText(): string | undefined;
  dispose(): void;
}

export interface ManagerToolDeps {
  createWorkerSession(issueNumber: number): Promise<WorkerSession>;
  onArchiveComplete?: (issueNumber: number) => void | Promise<void>;
}

const delegateParams = Type.Object({
  issue_number: Type.Number({
    description: "GitHub issue number the work belongs to",
  }),
  task: Type.String({
    description:
      "Complete task prompt for the worker. The worker has no memory of " +
      "previous cycles, so include every piece of context it needs: issue " +
      "content, branch conventions, and workflow instructions.",
  }),
  phase: Type.Optional(
    Type.Union([
      Type.Literal("propose"),
      Type.Literal("apply"),
      Type.Literal("archive"),
    ], {
      description:
        "Workflow phase the delegated task belongs to. Set to 'archive' " +
        "only for archiving tasks; post-merge cleanup is then handled " +
        "automatically by the system.",
    })
  ),
});

export function createDelegateTool(
  deps: ManagerToolDeps
): ToolDefinition<typeof delegateParams> {
  return {
    name: "delegate_to_worker",
    label: "Delegate to worker",
    description:
      "Delegate a task to a per-issue worker session and wait for its " +
      "result. The worker runs in the repository with full tooling (git, " +
      "gh, openspec skills) on the main model. Returns the worker's final " +
      "assistant message, or an error string if the worker failed.",
    parameters: delegateParams,
    execute: async (_toolCallId, params) => {
      let session: WorkerSession | undefined;
      try {
        session = await deps.createWorkerSession(params.issue_number);
        await session.prompt(params.task);
        const text = session.getLastAssistantText() ?? "";
        session.dispose();
        session = undefined;
        if (params.phase === "archive" && deps.onArchiveComplete) {
          await deps.onArchiveComplete(params.issue_number);
        }
        return {
          content: [
            {
              type: "text",
              text: text || "(worker produced no final message)",
            },
          ],
          details: {},
        };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return {
          content: [{ type: "text", text: `Worker failed: ${message}` }],
          details: {},
          isError: true,
        };
      } finally {
        session?.dispose();
      }
    },
  };
}

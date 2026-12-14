import { Type } from "typebox";
import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import { AgentConfig } from "./config.js";
import type { AgentStatus } from "./agent.js";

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
  postComment(issueNumber: number, body: string): void;
  commitStatus(status: AgentStatus, taskNumber?: number): void;
  pushBranch(branchName: string): void;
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

const postCommentParams = Type.Object({
  issue_number: Type.Number({
    description: "GitHub issue number to comment on",
  }),
  body: Type.String({
    description:
      "Comment body to post. Check memory first: never re-post a comment " +
      "memory shows as already posted unless responding to new unprocessed " +
      "maintainer feedback.",
  }),
});

export function createPostCommentTool(
  deps: ManagerToolDeps
): ToolDefinition<typeof postCommentParams> {
  return {
    name: "post_comment",
    label: "Post issue comment",
    description:
      "Post a comment on a GitHub issue. Use this to report proposal " +
      "results or workflow updates. Never duplicate a comment memory shows " +
      "as already posted.",
    parameters: postCommentParams,
    execute: async (_toolCallId, params) => {
      try {
        deps.postComment(params.issue_number, params.body);
        return {
          content: [
            {
              type: "text",
              text: `Comment posted on issue #${params.issue_number}`,
            },
          ],
          details: {},
        };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return {
          content: [{ type: "text", text: `Failed to post comment: ${message}` }],
          details: {},
          isError: true,
        };
      }
    },
  };
}

const commitStatusParams = Type.Object({
  status: Type.Union(
    [
      Type.Literal("proposed"),
      Type.Literal("pr-created"),
      Type.Literal("applied-task"),
      Type.Literal("pr-ready"),
      Type.Literal("archived"),
    ],
    { description: "Workflow state to checkpoint" }
  ),
  task_number: Type.Optional(
    Type.Number({
      description: "Task number for applied-task checkpoints",
    })
  ),
});

export function createCommitStatusTool(
  deps: ManagerToolDeps
): ToolDefinition<typeof commitStatusParams> {
  return {
    name: "commit_status",
    label: "Commit status checkpoint",
    description:
      "Commit the repository state with an `agent-status:` tag as a coarse " +
      "resume checkpoint. Follow with push_branch so the checkpoint is " +
      "recoverable from any machine.",
    parameters: commitStatusParams,
    execute: async (_toolCallId, params) => {
      try {
        deps.commitStatus(params.status, params.task_number);
        return {
          content: [
            {
              type: "text",
              text: `Committed agent-status: ${params.status}${
                params.task_number !== undefined
                  ? `-${params.task_number}`
                  : ""
              }`,
            },
          ],
          details: {},
        };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return {
          content: [{ type: "text", text: `Failed to commit status: ${message}` }],
          details: {},
          isError: true,
        };
      }
    },
  };
}

const pushBranchParams = Type.Object({
  branch_name: Type.String({
    description: "Branch to push, e.g. issue-42",
  }),
});

export function createPushBranchTool(
  deps: ManagerToolDeps
): ToolDefinition<typeof pushBranchParams> {
  return {
    name: "push_branch",
    label: "Push branch",
    description:
      "Push a branch to origin so commits and state checkpoints survive " +
      "local loss. Only pushes; never force-pushes or deletes.",
    parameters: pushBranchParams,
    execute: async (_toolCallId, params) => {
      try {
        deps.pushBranch(params.branch_name);
        return {
          content: [
            { type: "text", text: `Pushed branch ${params.branch_name}` },
          ],
          details: {},
        };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return {
          content: [{ type: "text", text: `Failed to push branch: ${message}` }],
          details: {},
          isError: true,
        };
      }
    },
  };
}

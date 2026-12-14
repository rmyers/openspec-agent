import { Type } from "typebox";
import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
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
  memoryPath: string;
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

const updateMemoryParams = Type.Object({
  issue_number: Type.Optional(
    Type.Number({
      description:
        "Issue whose section to replace. Required with 'section' unless " +
        "'full' is given.",
    })
  ),
  section: Type.Optional(
    Type.String({
      description:
        "Full markdown body for the issue's '## issue-<number>' section " +
        "(without the heading line). Replaces the existing section, or " +
        "appends it when missing.",
    })
  ),
  full: Type.Optional(
    Type.String({
      description:
        "Complete replacement content for memory.md. Use only to " +
        "reconstruct the file after loss or corruption.",
    })
  ),
});

export function createUpdateMemoryTool(
  deps: ManagerToolDeps
): ToolDefinition<typeof updateMemoryParams> {
  return {
    name: "update_memory",
    label: "Update memory file",
    description:
      "Update the global memory file (memory.md). Replace one issue's " +
      "section with 'issue_number' + 'section', or rewrite the whole file " +
      "with 'full' (reconstruction after loss only). This is the only file " +
      "the manager may write.",
    parameters: updateMemoryParams,
    execute: async (_toolCallId, params) => {
      try {
        if (params.full !== undefined) {
          writeFileSync(deps.memoryPath, params.full, "utf8");
          return {
            content: [{ type: "text", text: "Memory file rewritten" }],
            details: {},
          };
        }
        if (params.issue_number === undefined || params.section === undefined) {
          return {
            content: [
              {
                type: "text",
                text:
                  "Invalid update: provide 'full', or both 'issue_number' " +
                  "and 'section'",
              },
            ],
            details: {},
            isError: true,
          };
        }
        const heading = `## issue-${params.issue_number}`;
        const existing = existsSync(deps.memoryPath)
          ? readFileSync(deps.memoryPath, "utf8")
          : "";
        const updated = replaceIssueSection(existing, heading, params.section);
        writeFileSync(deps.memoryPath, updated, "utf8");
        return {
          content: [
            { type: "text", text: `Memory section ${heading} updated` },
          ],
          details: {},
        };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return {
          content: [{ type: "text", text: `Failed to update memory: ${message}` }],
          details: {},
          isError: true,
        };
      }
    },
  };
}

// replaceIssueSection swaps the body of a '## issue-<n>' section, appending the
// section when it does not exist yet. Kept pure so it can be unit-tested
// without the filesystem.
export function replaceIssueSection(
  content: string,
  heading: string,
  section: string
): string {
  const lines = content.split("\n");
  const start = lines.findIndex((line) => line.trim() === heading);
  const bodyLines = section.replace(/\n+$/, "").split("\n");
  if (start === -1) {
    const trimmed = content.replace(/\n+$/, "");
    return `${trimmed}\n\n${heading}\n${bodyLines.join("\n")}\n`;
  }
  let nextHeading = -1;
  for (let i = start + 1; i < lines.length; i++) {
    if (lines[i].startsWith("## ")) {
      nextHeading = i;
      break;
    }
  }
  const before = lines.slice(0, start + 1);
  const after = nextHeading === -1 ? [] : lines.slice(nextHeading);
  const rebuilt = [
    ...before,
    ...bodyLines,
    ...(after.length > 0 ? ["", ...after] : []),
  ].join("\n");
  if (content.endsWith("\n") && !rebuilt.endsWith("\n")) {
    return rebuilt + "\n";
  }
  return rebuilt;
}

// MANAGER_TOOL_NAMES is the non-destructive allowlist for the manager session.
// Destructive operations (label changes, merges, force-push, deletions) are
// deliberately absent and must never be added here.
export const MANAGER_TOOL_NAMES = [
  "delegate_to_worker",
  "post_comment",
  "commit_status",
  "push_branch",
  "update_memory",
] as const;

export function createManagerTools(deps: ManagerToolDeps): ToolDefinition[] {
  return [
    createDelegateTool(deps),
    createPostCommentTool(deps),
    createCommitStatusTool(deps),
    createPushBranchTool(deps),
    createUpdateMemoryTool(deps),
  ];
}

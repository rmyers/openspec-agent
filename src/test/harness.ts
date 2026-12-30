import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Worker } from "node:worker_threads";
import type { AgentConfig } from "../config.js";

export interface ToolCallScript {
  name: string;
  args: Record<string, unknown>;
}

export type ManagerTurn = ToolCallScript | { text: string };

export interface GhRequest {
  method: string;
  path: string;
  body?: unknown;
}

export interface LlmRequest {
  model: string;
  systemPrompt: string;
  userPrompt: string;
  // Roles of every message in the request, in order (tool calls annotated),
  // so tests can assert on carried session history shape.
  messageRoles?: string[];
  // Content of every user message in the request, in order — the last entry
  // equals userPrompt. Lets tests observe carried session history (a resumed
  // session re-sends prior user messages) rather than only the newest prompt.
  userPrompts?: string[];
}

export interface FakePullRequestComment {
  databaseId: number;
  author: { login: string } | null;
  createdAt: string;
}

export interface FakePullRequest {
  number: number;
  state: string;
  merged: boolean;
  isDraft?: boolean;
  reviewDecision: string | null;
  // CI check status of the PR head (GitHub StatusState) or null/undefined
  // when the head has no checks. The server reshapes it into the commits
  // connection the evidence parser expects.
  checkStatus?: string | null;
  headRefName: string;
  headRefOid: string;
  comments: FakePullRequestComment[];
  // Inline review comments grouped into threads, mirroring the GraphQL
  // reviewThreads shape the evidence parser expects.
  reviewThreads?: Array<{ comments: FakePullRequestComment[] }>;
}

export interface FakeGithub {
  user: { login: string };
  issues: unknown[];
  comments: Record<number, unknown[]>;
  pullRequests?: FakePullRequest[];
}

interface RequestSnapshot {
  gh: GhRequest[];
  llm: LlmRequest[];
}

// TestHarness runs full agent poll cycles against fake infrastructure: a
// worker-thread HTTP server that plays both the LLM proxy
// (/v1/chat/completions) and the GitHub API (everything else), plus a
// throwaway git repo with a bare remote. The server lives in a worker thread
// because the agent's gh/git calls are synchronous and would otherwise block
// an in-process server into a deadlock.
export class TestHarness {
  readonly repoDir: string;
  readonly remoteDir: string;
  readonly sessionsDir: string;
  readonly agentDir: string;
  readonly root: string;
  readonly github: FakeGithub = {
    user: { login: "openspec-bot" },
    issues: [],
    comments: {},
  };
  managerTurns: ManagerTurn[] = [];
  workerFinalText = "worker completed its task";
  managerModel = "small-model";

  private worker: Worker | null = null;
  private baseUrl = "";
  private pending = new Map<
    number,
    { resolve: (value: unknown) => void; reject: (err: Error) => void }
  >();
  private messageCounter = 0;
  private snapshot: RequestSnapshot | null = null;

  constructor() {
    this.root = mkdtempSync(join(tmpdir(), "openspec-agent-it-"));
    this.repoDir = join(this.root, "repo");
    this.remoteDir = join(this.root, "remote.git");
    this.sessionsDir = join(this.root, "sessions");
    this.agentDir = join(this.root, "agent-dir");
    mkdirSync(this.repoDir, { recursive: true });
    mkdirSync(this.sessionsDir, { recursive: true });
    mkdirSync(this.agentDir, { recursive: true });
    process.env.PI_CODING_AGENT_DIR = this.agentDir;
    this.initRepo();
  }

  private initRepo(): void {
    execFileSync("git", ["init", this.repoDir], { stdio: "pipe" });
    execFileSync("git", ["config", "user.name", "test"], {
      cwd: this.repoDir,
      stdio: "pipe",
    });
    execFileSync("git", ["config", "user.email", "test@example.com"], {
      cwd: this.repoDir,
      stdio: "pipe",
    });
    execFileSync("git", ["commit", "--allow-empty", "-m", "init"], {
      cwd: this.repoDir,
      stdio: "pipe",
    });
    execFileSync("git", ["init", "--bare", this.remoteDir], { stdio: "pipe" });
    execFileSync("git", ["remote", "add", "origin", this.remoteDir], {
      cwd: this.repoDir,
      stdio: "pipe",
    });
    // Post-merge cleanup checks out `main` before deleting an issue branch,
    // so the default branch must be named `main` regardless of the host's
    // git init.defaultBranch setting.
    const current = execFileSync(
      "git",
      ["rev-parse", "--abbrev-ref", "HEAD"],
      { cwd: this.repoDir, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] }
    ).trim();
    if (current !== "main") {
      execFileSync("git", ["branch", "-m", "main"], {
        cwd: this.repoDir,
        stdio: "pipe",
      });
    }
  }

  async start(): Promise<string> {
    this.worker = new Worker(
      new URL("./harness-server-worker.js", import.meta.url)
    );
    this.worker.on("message", (message: Record<string, unknown>) => {
      if (message.type === "ready") {
        this.baseUrl = `http://127.0.0.1:${message.port}`;
        return;
      }
      const id = message.id as number | undefined;
      if (id !== undefined && this.pending.has(id)) {
        const entry = this.pending.get(id)!;
        this.pending.delete(id);
        if (message.type === "requests-response") {
          this.snapshot = {
            gh: message.gh as GhRequest[],
            llm: message.llm as LlmRequest[],
          };
          entry.resolve(this.snapshot);
        } else {
          entry.resolve(message);
        }
      }
    });
    await new Promise<void>((resolve, reject) => {
      const check = (): void => {
        if (this.baseUrl) {
          resolve();
          return;
        }
        setTimeout(check, 10);
      };
      this.worker?.once("error", reject);
      check();
    });
    return this.baseUrl;
  }

  private request(type: string, payload: Record<string, unknown>): Promise<unknown> {
    this.messageCounter += 1;
    const id = this.messageCounter;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.worker?.postMessage({ type, id, ...payload });
    });
  }

  // applyState pushes the current fixtures and manager script to the server
  // and waits for acknowledgement, so the next cycle sees them.
  async applyState(): Promise<void> {
    await this.request("state", {
      github: this.github,
      managerTurns: this.managerTurns,
      workerFinalText: this.workerFinalText,
      managerModel: this.managerModel,
    });
  }

  // createIssueBranch sets up an issue branch with a work commit so the
  // snapshot's branchState reflects prior work.
  createIssueBranch(issueNumber: number, message?: string): void {
    const current = execFileSync(
      "git",
      ["rev-parse", "--abbrev-ref", "HEAD"],
      { cwd: this.repoDir, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] }
    ).trim();
    execFileSync("git", ["checkout", "-b", `issue-${issueNumber}`], {
      cwd: this.repoDir,
      stdio: "pipe",
    });
    writeFileSync(
      join(this.repoDir, `notes-${issueNumber}.md`),
      `issue ${issueNumber}\n`,
      "utf8"
    );
    execFileSync("git", ["add", "-A"], { cwd: this.repoDir, stdio: "pipe" });
    execFileSync(
      "git",
      ["commit", "-m", message ?? `work on issue ${issueNumber}`],
      { cwd: this.repoDir, stdio: "pipe" }
    );
    execFileSync("git", ["checkout", current], {
      cwd: this.repoDir,
      stdio: "pipe",
    });
  }

  async snapshotRequests(): Promise<RequestSnapshot> {
    if (!this.snapshot) {
      await this.request("requests", {});
    }
    return this.snapshot!;
  }

  async managerRequests(): Promise<LlmRequest[]> {
    const snapshot = await this.snapshotRequests();
    return snapshot.llm.filter((request) => request.model === this.managerModel);
  }

  async workerRequests(): Promise<LlmRequest[]> {
    const snapshot = await this.snapshotRequests();
    return snapshot.llm.filter((request) => request.model !== this.managerModel);
  }

  async postedComments(): Promise<Array<{ issue: number; body: string }>> {
    const snapshot = await this.snapshotRequests();
    return snapshot.gh
      .filter(
        (request) =>
          request.method === "POST" &&
          /^\/repos\/[^/]+\/[^/]+\/issues\/\d+\/comments$/.test(request.path)
      )
      .map((request) => ({
        issue: Number(
          request.path.match(/\/issues\/(\d+)\/comments$/)?.[1] ?? 0
        ),
        body: String((request.body as { body?: string })?.body ?? ""),
      }));
  }

  agentConfig(overrides: Partial<AgentConfig> = {}): AgentConfig {
    return {
      repoPath: this.repoDir,
      githubOwner: "test",
      githubRepo: "test-repo",
      maintainers: ["alice"],
      sessionsDir: this.sessionsDir,
      pollIntervalMs: 1000,
      proxyUrl: this.baseUrl,
      modelName: "main-model",
      smallModelName: this.managerModel,
      ...overrides,
    };
  }

  async close(): Promise<void> {
    if (this.worker) {
      await this.worker.terminate();
      this.worker = null;
    }
    rmSync(this.root, { recursive: true, force: true });
  }
}

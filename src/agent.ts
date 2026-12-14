import { execSync, execFileSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import {
  createAgentSession,
  SessionManager,
  ModelRuntime,
  DefaultResourceLoader,
  getAgentDir,
  type ExtensionFactory,
} from "@earendil-works/pi-coding-agent";
import { AgentConfig } from "./config.js";
import {
  buildManagerSystemPrompt,
  buildSnapshot,
  createManagerSystemPromptExtension,
  createManagerTools,
  MANAGER_CYCLE_INSTRUCTION,
  MANAGER_TOOL_NAMES,
  resolveManagerModelName,
  type BranchState,
  type ManagerToolDeps,
  type WorkerSession,
} from "./manager.js";
import { memoryFilePath, readMemoryFile, seedMemoryFile } from "./memory.js";

export interface Issue {
  number: number;
  title: string;
  body: string;
  author: string;
  labels: string[];
  comments: Comment[];
}

export interface Comment {
  author: string;
  body: string;
  createdAt: string;
}

export type AgentStatus =
  | "proposed"
  | "pr-created"
  | "applied-task"
  | "pr-ready"
  | "archived";

export interface StateInfo {
  status: AgentStatus;
  taskNumber?: number;
}

// buildIssueAttributionHeaders returns the internal attribution headers that
// tag a session's provider requests with the issue number. Kept pure so it can
// be unit-tested without the SDK.
export function buildIssueAttributionHeaders(
  issueNumber: number
): Record<string, string> {
  return { "X-Issue-Number": String(issueNumber) };
}

// createAttributionExtensionFactory builds the inline extension that tags every
// provider request of a worker session with the issue's attribution header.
// Kept pure so it can be unit-tested without the SDK.
export function createAttributionExtensionFactory(
  issueNumber: number
): ExtensionFactory {
  return (pi) => {
    pi.on("before_provider_headers", (event) => {
      Object.assign(event.headers, buildIssueAttributionHeaders(issueNumber));
    });
  };
}

interface RestIssue {
  number: number;
  title: string;
  body: string | null;
  user?: { login: string } | null;
  labels: { name: string }[];
  pull_request?: unknown;
}

interface RestComment {
  user: { login: string } | null;
  body: string;
  created_at: string;
}

// Pi SDK sessions reach the LLM through the credential-injection proxy, which
// overwrites the Authorization header with the real key. The placeholder key
// only satisfies the SDK's auth check; no LLM secret enters this container.
const LLM_PROVIDER_ID = "openspec-proxy";
const LLM_API_KEY_PLACEHOLDER = "proxy-injected";

// buildProviderModelIds lists the model IDs to register on the proxy provider:
// the main model plus the manager model when it differs. Kept pure so it can be
// unit-tested without the SDK.
export function buildProviderModelIds(
  config: Pick<AgentConfig, "modelName" | "smallModelName">
): string[] {
  if (!config.modelName) {
    throw new Error(
      "MODEL_NAME environment variable is required to run Pi SDK sessions"
    );
  }
  const modelIds = [config.modelName];
  const managerModelName = resolveManagerModelName(config);
  if (managerModelName !== config.modelName) {
    modelIds.push(managerModelName);
  }
  return modelIds;
}

export interface GhApiOptions {
  method?: string;
  input?: unknown;
  issueNumber?: number;
}

// buildGhApiArgs constructs the gh CLI argument list for a proxied API call.
// Kept pure so it can be unit-tested without the gh binary.
export function buildGhApiArgs(
  proxyUrl: string,
  path: string,
  options: GhApiOptions = {}
): string[] {
  const base = proxyUrl.replace(/\/+$/, "");
  const args = ["api"];
  if (options.method && options.method !== "GET") {
    args.push("-X", options.method);
  }
  if (options.issueNumber !== undefined) {
    args.push("-H", `X-Issue-Number: ${options.issueNumber}`);
  }
  if (options.input !== undefined) {
    args.push("--input", "-");
  }
  args.push(`${base}${path}`);
  return args;
}

// buildStatusCommitMessage renders the agent-status commit message for a state
// checkpoint. Kept pure so it can be unit-tested without git.
export function buildStatusCommitMessage(
  status: AgentStatus,
  taskNumber?: number
): string {
  let message = `agent-status: ${status}`;
  if (taskNumber !== undefined) {
    message += `-${taskNumber}`;
  }
  return message;
}

// buildPushCommand renders the git push command for a branch. Kept pure so it
// can be unit-tested without git.
export function buildPushCommand(branchName: string): string {
  return `git push -u origin ${branchName}`;
}

// parseAgentStatusTag extracts the agent-status checkpoint from a commit
// message. Kept pure so it can be unit-tested without git.
export function parseAgentStatusTag(commitMessage: string): StateInfo | null {
  const match = commitMessage.match(/agent-status:\s*([a-z-]+?)(?:-(\d+))?(?:\s|$)/);
  if (!match) {
    return null;
  }
  const status = match[1] as AgentStatus;
  const taskNumber = match[2] ? parseInt(match[2], 10) : undefined;
  return { status, taskNumber };
}

export class Agent {
  private config: AgentConfig;
  private running = false;
  private agentLogin: string | null = null;

  constructor(config: AgentConfig) {
    this.config = config;
  }

  async run(): Promise<void> {
    this.running = true;
    while (this.running) {
      try {
        await this.pollOnce();
      } catch (err) {
        console.error("Agent poll error:", err);
      }
      await new Promise((resolve) =>
        setTimeout(resolve, this.config.pollIntervalMs)
      );
    }
  }

  stop(): void {
    this.running = false;
  }

  private async pollOnce(): Promise<void> {
    const issues = await this.fetchIssues();
    const filteredIssues = this.filterByMaintainer(issues);
    const agentLogin = await this.resolveAgentLogin();
    const path = memoryFilePath(this.config.sessionsDir);
    seedMemoryFile(path);
    const memory = readMemoryFile(path);
    const branchStates: Record<number, BranchState> = {};
    for (const issue of filteredIssues) {
      if (issue.labels.some((label) => label.startsWith("agent:"))) {
        branchStates[issue.number] = this.readBranchState(issue.number);
      }
    }
    await this.runManagerCycle(filteredIssues, agentLogin, memory, branchStates);
  }

  // readBranchState reports whether an issue branch exists and its latest
  // agent-status checkpoint, so the manager can reconstruct memory after loss
  // without running git itself.
  private readBranchState(issueNumber: number): BranchState {
    const branchName = `issue-${issueNumber}`;
    for (const ref of [branchName, `origin/${branchName}`]) {
      try {
        const output = execSync(`git log -1 --format=%s ${ref}`, {
          cwd: this.config.repoPath,
          encoding: "utf8",
          stdio: ["pipe", "pipe", "pipe"],
        });
        const state = parseAgentStatusTag(output);
        return {
          exists: true,
          lastStatus: state ? state.status : null,
          taskNumber: state?.taskNumber,
        };
      } catch {
        // Try the next ref.
      }
    }
    return { exists: false, lastStatus: null };
  }

  // resolveAgentLogin fetches the agent's own GitHub account once per process
  // so the manager can classify its own comments separately from maintainer
  // feedback.
  private async resolveAgentLogin(): Promise<string> {
    if (this.agentLogin === null) {
      const user = JSON.parse(this.ghApi("/user")) as { login: string };
      this.agentLogin = user.login;
    }
    return this.agentLogin;
  }

  // runManagerCycle starts a fresh manager session for one poll cycle: it
  // receives the snapshot as its system prompt and decides per issue whether
  // to delegate work, wait, or record only.
  private async runManagerCycle(
    issues: Issue[],
    agentLogin: string,
    memory: string | null,
    branchStates: Record<number, BranchState>
  ): Promise<void> {
    const snapshot = buildSnapshot({
      issues,
      maintainers: this.config.maintainers,
      agentLogin,
      memory,
      branchStates,
    });
    const systemPrompt = buildManagerSystemPrompt({
      snapshot,
      githubOwner: this.config.githubOwner,
      githubRepo: this.config.githubRepo,
      proxyUrl: this.config.proxyUrl,
    });

    const { runtime, managerModel } = await this.createModelRuntime();
    const resourceLoader = await this.createManagerResourceLoader(systemPrompt);
    const { session } = await createAgentSession({
      cwd: this.config.repoPath,
      sessionManager: SessionManager.inMemory(this.config.repoPath),
      modelRuntime: runtime,
      resourceLoader,
      model: managerModel,
      customTools: createManagerTools(this.createManagerToolDeps()),
      tools: [...MANAGER_TOOL_NAMES],
    });

    console.log(`Running manager cycle with ${snapshot.issues.length} issue(s)`);
    try {
      await session.prompt(MANAGER_CYCLE_INSTRUCTION);
      const summary = session.getLastAssistantText();
      if (summary) {
        console.log(`Manager cycle summary: ${summary}`);
      }
    } finally {
      session.dispose();
    }
  }

  private createManagerResourceLoader(
    systemPrompt: string
  ): Promise<DefaultResourceLoader> {
    const loader = new DefaultResourceLoader({
      cwd: this.config.repoPath,
      agentDir: getAgentDir(),
      extensionFactories: [createManagerSystemPromptExtension(systemPrompt)],
    });
    return loader.reload().then(() => loader);
  }

  private createManagerToolDeps(): ManagerToolDeps {
    return {
      createWorkerSession: (issueNumber) => this.createWorkerSession(issueNumber),
      onArchiveComplete: (issueNumber) => this.cleanupAfterMerge(issueNumber),
      postComment: (issueNumber, body) => this.postComment(issueNumber, body),
      commitStatus: (status, taskNumber) => this.commitState(status, taskNumber),
      pushBranch: (branchName) => this.pushBranch(branchName),
      ensureBranch: (branchName) => this.ensureBranch(branchName),
      memoryPath: memoryFilePath(this.config.sessionsDir),
    };
  }

  // createWorkerSession builds the per-issue worker session the manager
  // delegates to: main model, persistent session directory, and issue
  // attribution on provider requests.
  private async createWorkerSession(issueNumber: number): Promise<WorkerSession> {
    const sessionDir = join(this.config.sessionsDir, String(issueNumber));
    if (!existsSync(sessionDir)) {
      mkdirSync(sessionDir, { recursive: true });
    }
    const sessionManager = SessionManager.create(this.config.repoPath, sessionDir);
    const { runtime, model } = await this.createModelRuntime();
    const resourceLoader =
      await this.createIssueAttributionResourceLoader(issueNumber);
    const { session } = await createAgentSession({
      cwd: this.config.repoPath,
      sessionManager,
      modelRuntime: runtime,
      resourceLoader,
      model,
    });
    console.log(`Created worker session for issue #${issueNumber}`);
    return session;
  }

  // ghApi invokes the gh CLI against the credential-injection proxy using a
  // full URL. gh cannot be pointed at a custom base URL for its high-level
  // commands, but `gh api` accepts absolute URLs over plain HTTP. gh refuses
  // to run without any token, yet never sends GH_TOKEN to non-github.com
  // hosts, so a placeholder satisfies the check while the proxy injects the
  // real Authorization header upstream.
  private ghApi(path: string, options: GhApiOptions = {}): string {
    const args = buildGhApiArgs(this.config.proxyUrl, path, options);
    return execFileSync("gh", args, {
      cwd: this.config.repoPath,
      encoding: "utf8",
      input:
        options.input !== undefined ? JSON.stringify(options.input) : undefined,
      env: {
        ...process.env,
        GH_TOKEN: process.env.GH_TOKEN || "proxy-injected",
        GH_NO_UPDATE_NOTIFIER: "1",
        GH_PROMPT_DISABLED: "1",
      },
    });
  }

  private async fetchIssues(): Promise<Issue[]> {
    const listing = JSON.parse(
      this.ghApi(
        `/repos/${this.config.githubOwner}/${this.config.githubRepo}/issues?state=open&per_page=100`
      )
    ) as RestIssue[];

    const issues: Issue[] = [];
    for (const item of listing) {
      if (item.pull_request !== undefined) {
        continue;
      }
      const issue: Issue = {
        number: item.number,
        title: item.title,
        body: item.body ?? "",
        author: item.user?.login ?? "",
        labels: item.labels.map((label) => label.name),
        comments: [],
      };
      if (issue.labels.some((label) => label.startsWith("agent:"))) {
        issue.comments = this.fetchComments(issue.number);
      }
      issues.push(issue);
    }
    return issues;
  }

  private fetchComments(issueNumber: number): Comment[] {
    const comments = JSON.parse(
      this.ghApi(
        `/repos/${this.config.githubOwner}/${this.config.githubRepo}/issues/${issueNumber}/comments`,
        { issueNumber }
      )
    ) as RestComment[];
    return comments.map((comment) => ({
      author: comment.user?.login ?? "",
      body: comment.body,
      createdAt: comment.created_at,
    }));
  }

  private filterByMaintainer(issues: Issue[]): Issue[] {
    return issues.filter((issue) => {
      // Check if any comment is from a maintainer
      const hasMaintainerComment = issue.comments.some((comment) =>
        this.isMaintainer(comment.author)
      );

      // Also check if the issue itself has agent labels (for initial labeling)
      const hasAgentLabel = issue.labels.some((label) =>
        label.startsWith("agent:")
      );

      return hasMaintainerComment || hasAgentLabel;
    });
  }

  private isMaintainer(author: string): boolean {
    return this.config.maintainers.includes(author);
  }

  // Expose for testing
  testIsMaintainer(author: string): boolean {
    return this.isMaintainer(author);
  }

  // Expose for testing: run a single poll cycle without the interval loop.
  async testPollOnce(): Promise<void> {
    await this.pollOnce();
  }

  private postComment(issueNumber: number, body: string): void {
    this.ghApi(
      `/repos/${this.config.githubOwner}/${this.config.githubRepo}/issues/${issueNumber}/comments`,
      {
        method: "POST",
        input: { body },
        issueNumber,
      }
    );
    console.log(`Commented on issue #${issueNumber}`);
  }

  private pushBranch(branchName: string): void {
    execSync(buildPushCommand(branchName), {
      cwd: this.config.repoPath,
      encoding: "utf8",
    });
    console.log(`Pushed branch ${branchName}`);
  }

  private ensureBranch(branchName: string): void {
    const branchExists = this.branchExists(branchName);

    if (branchExists) {
      console.log(`Branch ${branchName} already exists, checking out...`);
      execSync(`git checkout ${branchName}`, {
        cwd: this.config.repoPath,
        encoding: "utf8",
      });
    } else {
      console.log(`Creating branch ${branchName}...`);
      execSync(`git checkout -b ${branchName}`, {
        cwd: this.config.repoPath,
        encoding: "utf8",
      });
    }
  }

  private branchExists(branchName: string): boolean {
    try {
      execSync(`git rev-parse --verify ${branchName}`, {
        cwd: this.config.repoPath,
        encoding: "utf8",
        stdio: "pipe",
      });
      return true;
    } catch {
      return false;
    }
  }

  private commitState(status: AgentStatus, taskNumber?: number): void {
    const message = buildStatusCommitMessage(status, taskNumber);

    execSync("git add -A", {
      cwd: this.config.repoPath,
      encoding: "utf8",
    });
    execSync(`git commit -m "${message}"`, {
      cwd: this.config.repoPath,
      encoding: "utf8",
    });

    console.log(`Committed state: ${message}`);
  }

  // Expose for testing and future workflow implementation
  testCommitState(status: AgentStatus, taskNumber?: number): void {
    this.commitState(status, taskNumber);
  }

  // Builds an inline extension that tags every provider request of the
  // session with the issue's attribution header.
  private createIssueAttributionExtension(issueNumber: number): ExtensionFactory {
    return createAttributionExtensionFactory(issueNumber);
  }

  // Creates a resource loader carrying the issue-attribution extension so the
  // proxy can attribute this session's requests to the issue.
  private async createIssueAttributionResourceLoader(
    issueNumber: number
  ): Promise<DefaultResourceLoader> {
    const loader = new DefaultResourceLoader({
      cwd: this.config.repoPath,
      agentDir: getAgentDir(),
      extensionFactories: [this.createIssueAttributionExtension(issueNumber)],
    });
    await loader.reload();
    return loader;
  }

  // createModelRuntime builds a ModelRuntime whose only provider points at the
  // LLM proxy: requests go to ${proxyUrl}/v1 carrying a placeholder API key
  // that the proxy replaces with the real LLM_API_KEY. MODEL_NAME selects the
  // model served by that endpoint, and SMALL_MODEL_NAME (when set) registers the
  // manager model alongside it.
  private async createModelRuntime() {
    const modelIds = buildProviderModelIds(this.config);
    const runtime = await ModelRuntime.create();
    runtime.registerProvider(LLM_PROVIDER_ID, {
      name: "OpenSpec Proxy LLM",
      baseUrl: `${this.config.proxyUrl.replace(/\/+$/, "")}/v1`,
      apiKey: LLM_API_KEY_PLACEHOLDER,
      api: "openai-completions",
      models: modelIds.map((id) => ({
        id,
        name: id,
        reasoning: false,
        input: ["text"],
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        contextWindow: 128_000,
        maxTokens: 8_192,
      })),
    });
    const model = this.requireModel(runtime, this.config.modelName as string);
    const managerModel = this.requireModel(
      runtime,
      resolveManagerModelName(this.config)
    );
    return { runtime, model, managerModel };
  }

  private requireModel(runtime: ModelRuntime, modelName: string) {
    const model = runtime.getModel(LLM_PROVIDER_ID, modelName);
    if (!model) {
      throw new Error(
        `Registered model ${modelName} was not found in the proxy provider`
      );
    }
    return model;
  }

  // cleanupAfterMerge is the TS-gated post-archive mechanism: it runs only
  // after a successful archive delegation, never on manager initiative.
  private async cleanupAfterMerge(issueNumber: number): Promise<void> {
    const branchName = `issue-${issueNumber}`;
    const sessionDir = join(this.config.sessionsDir, String(issueNumber));

    try {
      // Delete local branch
      execSync(`git branch -D ${branchName}`, {
        cwd: this.config.repoPath,
        encoding: "utf8",
      });
      console.log(`Deleted local branch ${branchName}`);
    } catch (err) {
      console.log(`Branch ${branchName} may not exist locally`);
    }

    try {
      // Delete session directory
      execSync(`rm -rf ${sessionDir}`, {
        cwd: this.config.repoPath,
        encoding: "utf8",
      });
      console.log(`Deleted session directory ${sessionDir}`);
    } catch (err) {
      console.log(`Session directory ${sessionDir} may not exist`);
    }
  }
}

export function createAgent(config?: Partial<AgentConfig>): Agent {
  const defaultConfig: AgentConfig = {
    repoPath: process.cwd(),
    githubOwner: "",
    githubRepo: "",
    maintainers: [],
    sessionsDir: ".pi/sessions",
    pollIntervalMs: 60_000,
    proxyUrl: "http://proxy:8080",
    ...config,
  };
  return new Agent(defaultConfig);
}

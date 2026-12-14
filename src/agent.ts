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
import { resolveManagerModelName } from "./manager.js";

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

interface RestPull {
  node_id: string;
  head: { ref: string };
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

export class Agent {
  private config: AgentConfig;
  private running = false;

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

    for (const issue of filteredIssues) {
      await this.processIssue(issue);
    }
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

  private async processIssue(issue: Issue): Promise<void> {
    console.log(`Processing issue #${issue.number}: ${issue.title}`);

    const branchName = `issue-${issue.number}`;
    await this.ensureBranch(branchName);

    const state = await this.readState();
    console.log(`Current state: ${state ? state.status : "none"}`);

    // Determine workflow based on labels
    const hasPropose = issue.labels.includes("agent:propose");
    const hasApply = issue.labels.includes("agent:apply");
    const hasArchive = issue.labels.includes("agent:archive");

    if (hasArchive) {
      await this.runArchiveWorkflow(issue);
      await this.commitState("archived");
      await this.pushBranch(branchName);
    } else if (hasApply) {
      await this.runApplyWorkflow(issue);
      // Check if all tasks are complete and mark PR ready
      await this.checkAndMarkPRReady(issue);
      // State will be committed by the apply workflow as tasks complete
    } else if (hasPropose) {
      const response = await this.runProposeWorkflow(issue);
      await this.commentOnIssue(issue, response);
      await this.commitState("proposed");
      await this.pushBranch(branchName);
    } else if (state) {
      // Resume from existing state if available
      await this.resumeFromState(state, issue);
    } else {
      console.log("No existing state or matching labels, skipping");
    }
  }

  private async commentOnIssue(issue: Issue, body: string): Promise<void> {
    this.ghApi(
      `/repos/${this.config.githubOwner}/${this.config.githubRepo}/issues/${issue.number}/comments`,
      {
        method: "POST",
        input: { body },
        issueNumber: issue.number,
      }
    );
    console.log(`Commented on issue #${issue.number}`);
  }

  private async pushBranch(branchName: string): Promise<void> {
    execSync(buildPushCommand(branchName), {
      cwd: this.config.repoPath,
      encoding: "utf8",
    });
    console.log(`Pushed branch ${branchName}`);
  }

  private async checkAndMarkPRReady(issue: Issue): Promise<void> {
    // Check if all tasks in the proposal are complete
    // For now, we'll assume the apply workflow handles this
    // In a full implementation, this would check the proposal tasks

    const branchName = `issue-${issue.number}`;

    try {
      const pulls = JSON.parse(
        this.ghApi(
          `/repos/${this.config.githubOwner}/${this.config.githubRepo}/pulls?state=open&per_page=100`,
          { issueNumber: issue.number }
        )
      ) as RestPull[];
      const pr = pulls.find((candidate) => candidate.head.ref === branchName);
      if (!pr) {
        console.log(`No open PR found for branch ${branchName}`);
        return;
      }

      this.ghApi("/graphql", {
        method: "POST",
        input: {
          query:
            "mutation($id: ID!) { markPullRequestReadyForReview(input: {pullRequestId: $id}) { pullRequest { isDraft } } }",
          variables: { id: pr.node_id },
        },
        issueNumber: issue.number,
      });
      console.log(`Marked PR for issue #${issue.number} as ready`);

      // Commit state and push
      await this.commitState("pr-ready");
      await this.pushBranch(branchName);
    } catch (err) {
      console.log(`Could not mark PR as ready for issue #${issue.number}`);
    }
  }

  private async resumeFromState(state: StateInfo, _issue: Issue): Promise<void> {
    console.log(`Resuming from state: ${state.status}`);

    switch (state.status) {
      case "proposed":
        console.log("Proposal already created, waiting for label change or feedback");
        break;
      case "pr-created":
        console.log("PR already created, continuing apply workflow");
        break;
      case "applied-task":
        console.log(`Resuming from task ${state.taskNumber}, continuing apply workflow`);
        break;
      case "pr-ready":
        console.log("PR is ready, waiting for label change to archive");
        break;
      case "archived":
        console.log("Already archived, should clean up");
        break;
      default:
        console.log(`Unknown state: ${state.status}`);
    }

    // TODO: Implement actual resume logic for each state
  }

  private async ensureBranch(branchName: string): Promise<void> {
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

  private async commitState(status: AgentStatus, taskNumber?: number): Promise<void> {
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
  async testCommitState(status: AgentStatus, taskNumber?: number): Promise<void> {
    await this.commitState(status, taskNumber);
  }

  private async readState(): Promise<StateInfo | null> {
    try {
      const output = execSync("git log -1 --format=%s", {
        cwd: this.config.repoPath,
        encoding: "utf8",
      });

      const match = output.match(/agent-status:\s*([a-z-]+)(?:-(\d+))?/);
      if (!match) {
        return null;
      }

      const status = match[1] as AgentStatus;
      const taskNumber = match[2] ? parseInt(match[2], 10) : undefined;

      return { status, taskNumber };
    } catch {
      return null;
    }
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

  private async createSessionForIssue(issue: Issue): Promise<void> {
    const sessionDir = join(this.config.sessionsDir, String(issue.number));

    // Ensure session directory exists
    if (!existsSync(sessionDir)) {
      mkdirSync(sessionDir, { recursive: true });
      console.log(`Created session directory: ${sessionDir}`);
    }

    // Create Pi SDK session with persistent storage
    const sessionManager = SessionManager.create(this.config.repoPath, sessionDir);

    // Configure model runtime with the proxy-backed LLM provider
    const { runtime: modelRuntime, model } = await this.createModelRuntime();

    const resourceLoader = await this.createIssueAttributionResourceLoader(issue.number);
    const { session } = await createAgentSession({
      cwd: this.config.repoPath,
      sessionManager,
      modelRuntime,
      resourceLoader,
      model,
    });

    console.log(`Created Pi session for issue #${issue.number}`);

    // TODO: Use session for workflow operations
    // For now, just dispose to clean up
    session.dispose();
  }

  private async runProposeWorkflow(issue: Issue): Promise<string> {
    const sessionDir = join(this.config.sessionsDir, String(issue.number));

    // Ensure session directory exists
    if (!existsSync(sessionDir)) {
      mkdirSync(sessionDir, { recursive: true });
    }

    // Create Pi SDK session with persistent storage
    const sessionManager = SessionManager.create(this.config.repoPath, sessionDir);

    // Configure model runtime with the proxy-backed LLM provider
    const { runtime: modelRuntime, model } = await this.createModelRuntime();

    const resourceLoader = await this.createIssueAttributionResourceLoader(issue.number);
    const { session } = await createAgentSession({
      cwd: this.config.repoPath,
      sessionManager,
      modelRuntime,
      resourceLoader,
      model,
    });

    console.log(`Running propose workflow for issue #${issue.number}`);

    // Build the prompt for openspec propose
    const prompt = `openspec propose issue-${issue.number} ${issue.title}\n\n${issue.body}`;

    // Execute the prompt and wait for completion
    await session.prompt(prompt);

    // Get the assistant's response
    const response = session.getLastAssistantText() || "";

    console.log(`Propose workflow completed for issue #${issue.number}`);

    // Dispose session after completion
    session.dispose();

    return response;
  }

  private async runApplyWorkflow(issue: Issue): Promise<void> {
    const sessionDir = join(this.config.sessionsDir, String(issue.number));

    // Ensure session directory exists
    if (!existsSync(sessionDir)) {
      mkdirSync(sessionDir, { recursive: true });
    }

    // Create Pi SDK session with persistent storage
    const sessionManager = SessionManager.create(this.config.repoPath, sessionDir);

    // Configure model runtime with the proxy-backed LLM provider
    const { runtime: modelRuntime, model } = await this.createModelRuntime();

    const resourceLoader = await this.createIssueAttributionResourceLoader(issue.number);
    const { session } = await createAgentSession({
      cwd: this.config.repoPath,
      sessionManager,
      modelRuntime,
      resourceLoader,
      model,
    });

    console.log(`Running apply workflow for issue #${issue.number}`);

    // Create draft PR if it doesn't exist
    await this.createDraftPR(issue);
    await this.commitState("pr-created");
    await this.pushBranch(`issue-${issue.number}`);

    // Build the prompt for openspec apply
    const prompt = `/openspec-apply-change issue-${issue.number}`;

    // Execute the prompt and wait for completion
    await session.prompt(prompt);

    console.log(`Apply workflow completed for issue #${issue.number}`);

    // Dispose session after completion
    session.dispose();
  }

  private async createDraftPR(issue: Issue): Promise<void> {
    const branchName = `issue-${issue.number}`;

    try {
      this.ghApi(
        `/repos/${this.config.githubOwner}/${this.config.githubRepo}/pulls`,
        {
          method: "POST",
          input: {
            title: `Apply: issue #${issue.number}`,
            body: `Resolves #${issue.number}`,
            head: branchName,
            base: "main",
            draft: true,
          },
          issueNumber: issue.number,
        }
      );
      console.log(`Created draft PR for issue #${issue.number}`);
    } catch (err) {
      // PR might already exist, that's okay
      console.log(`PR for issue #${issue.number} may already exist`);
    }
  }

  private async runArchiveWorkflow(issue: Issue): Promise<void> {
    const sessionDir = join(this.config.sessionsDir, String(issue.number));

    // Ensure session directory exists
    if (!existsSync(sessionDir)) {
      mkdirSync(sessionDir, { recursive: true });
    }

    // Create Pi SDK session with persistent storage
    const sessionManager = SessionManager.create(this.config.repoPath, sessionDir);

    // Configure model runtime with the proxy-backed LLM provider
    const { runtime: modelRuntime, model } = await this.createModelRuntime();

    const resourceLoader = await this.createIssueAttributionResourceLoader(issue.number);
    const { session } = await createAgentSession({
      cwd: this.config.repoPath,
      sessionManager,
      modelRuntime,
      resourceLoader,
      model,
    });

    console.log(`Running archive workflow for issue #${issue.number}`);

    // Build the prompt for openspec archive
    const prompt = `/openspec-archive-change issue-${issue.number}`;

    // Execute the prompt and wait for completion
    await session.prompt(prompt);

    console.log(`Archive workflow completed for issue #${issue.number}`);

    // Dispose session after completion
    session.dispose();

    // Clean up local branch and session after archive
    await this.cleanupAfterMerge(issue);
  }

  private async cleanupAfterMerge(issue: Issue): Promise<void> {
    const branchName = `issue-${issue.number}`;
    const sessionDir = join(this.config.sessionsDir, String(issue.number));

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

  // Expose for testing
  async testCreateSession(issue: Issue): Promise<void> {
    await this.createSessionForIssue(issue);
  }

  // Expose for testing
  async testRunProposeWorkflow(issue: Issue): Promise<string> {
    return await this.runProposeWorkflow(issue);
  }

  // Expose for testing
  async testRunApplyWorkflow(issue: Issue): Promise<void> {
    await this.runApplyWorkflow(issue);
  }

  // Expose for testing
  async testRunArchiveWorkflow(issue: Issue): Promise<void> {
    await this.runArchiveWorkflow(issue);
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

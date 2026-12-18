import { execSync, execFileSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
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
  createDelegateTool,
  createManagerSystemPromptExtension,
  delegationGuardReason,
  isInScopeIssue,
  MANAGER_CYCLE_INSTRUCTION,
  resolveManagerModelName,
  type BranchState,
  type ManagerSnapshot,
  type ManagerToolDeps,
  type WorkerSession,
} from "./manager.js";
import { memoryFilePath, readMemoryFile, seedMemoryFile } from "./memory.js";
import {
  buildEvidenceQuery,
  evaluateGate,
  evidenceFilePath,
  mergeBranchEvidence,
  parseEvidenceResponse,
  readEvidenceFile,
  writeEvidenceFile,
  type Evidence,
  type LocalBranchEvidence,
} from "./evidence.js";
import {
  buildWorkerSystemPrompt,
  createWorkerSystemPromptExtension,
} from "./worker.js";

export interface Issue {
  number: number;
  title: string;
  body: string;
  author: string;
  labels: string[];
  comments: Comment[];
}

export interface Comment {
  id: number;
  author: string;
  body: string;
  createdAt: string;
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

// Workflow stages that compact the session when they complete. The archive
// stage is excluded: its session is deleted immediately afterward by cleanup.
export type CompactionStage = "propose" | "apply";

const STAGE_COMPACTION_INSTRUCTIONS: Record<CompactionStage, string> = {
  propose:
    "Summarize the completed propose stage of this workflow. Focus on: the " +
    "OpenSpec change created (name and purpose), the key design decisions " +
    "made, and the task outline from tasks.md.",
  apply:
    "Summarize the completed apply stage of this workflow. Focus on: tasks " +
    "completed, files changed, branch and PR state, and any remaining work.",
};

// buildStageCompactionInstructions returns the stage-specific instructions
// passed to session.compact() when a workflow stage completes, so the summary
// carries what the next stage needs. Kept pure so it can be unit-tested
// without the SDK.
export function buildStageCompactionInstructions(
  stage: CompactionStage
): string {
  return STAGE_COMPACTION_INSTRUCTIONS[stage];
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
  id: number;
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

// readBranchEvidence reads an issue branch's local and remote shas from the
// repository clone. The local branch takes precedence; the remote-tracking ref
// is the fallback so state survives on a fresh clone. Workflow state itself
// comes from PR state and tasks.md, not from commit tags. Kept as a plain
// function so it can be unit-tested against a throwaway repository.
export function readBranchEvidence(
  repoPath: string,
  issueNumber: number
): LocalBranchEvidence {
  const branchName = `issue-${issueNumber}`;
  const git = (command: string): string | null => {
    try {
      return execSync(`git ${command}`, {
        cwd: repoPath,
        encoding: "utf8",
        stdio: ["pipe", "pipe", "pipe"],
      }).trim();
    } catch {
      return null;
    }
  };

  const localSha = git(`rev-parse refs/heads/${branchName}`);
  const remoteSha = git(`rev-parse refs/remotes/origin/${branchName}`);

  return {
    exists: localSha !== null || remoteSha !== null,
    localSha,
    remoteSha,
  };
}

// IssueCleanupOutcome reports the result of one post-merge cleanup attempt
// for a single issue. `branchGone`/`sessionGone` are true when the artifact is
// absent after the attempt — deleted by this attempt or already missing. `acted`
// is true only when this attempt deleted something, so repeat cycles over an
// already-clean state stay silent. `error` is non-null when the attempt could
// not complete, so a later cycle can retry.
export interface IssueCleanupOutcome {
  issueNumber: number;
  branchGone: boolean;
  sessionGone: boolean;
  acted: boolean;
  error: string | null;
}

// cleanupIssueBranch performs worktree-safe post-merge cleanup for one issue:
// delete the local branch `issue-<n>` and the session directory. Git refuses to
// delete a branch checked out by a worktree ("cannot delete branch ... used by
// worktree"), so when the repository clone is on the issue branch it checks out
// `main` first. A local branch that does not exist is success, not an error —
// cleanup is idempotent and silent on repeat cycles. Kept as a plain function
// so it can be unit-tested against a throwaway repository.
export function cleanupIssueBranch(
  repoPath: string,
  sessionsDir: string,
  issueNumber: number
): IssueCleanupOutcome {
  const branchName = `issue-${issueNumber}`;
  const sessionDir = join(sessionsDir, String(issueNumber));
  const outcome: IssueCleanupOutcome = {
    issueNumber,
    branchGone: false,
    sessionGone: false,
    acted: false,
    error: null,
  };

  const gitOk = (command: string): boolean => {
    try {
      execSync(`git ${command}`, { cwd: repoPath, stdio: "pipe" });
      return true;
    } catch {
      return false;
    }
  };

  const branchExists = gitOk(`show-ref --verify --quiet refs/heads/${branchName}`);
  const sessionExists = existsSync(sessionDir);

  // Nothing left to clean up: idempotent success, no action, no log.
  if (!branchExists && !sessionExists) {
    outcome.branchGone = true;
    outcome.sessionGone = true;
    return outcome;
  }

  if (branchExists) {
    // Never ask the worktree to delete the branch it has checked out: move
    // the worktree to `main` first, or git refuses the deletion.
    const current = execSync("git rev-parse --abbrev-ref HEAD", {
      cwd: repoPath,
      encoding: "utf8",
      stdio: ["pipe", "pipe", "pipe"],
    }).trim();
    if (current === branchName && !gitOk("checkout main")) {
      outcome.error = `cannot check out main: branch ${branchName} is checked out by the worktree`;
      return outcome;
    }
    if (gitOk(`branch -D ${branchName}`)) {
      outcome.branchGone = true;
      outcome.acted = true;
    } else if (gitOk(`show-ref --verify --quiet refs/heads/${branchName}`)) {
      // The branch survived the delete (e.g. still used by a worktree): a
      // retryable failure, not success.
      outcome.error = `cannot delete local branch ${branchName}`;
      return outcome;
    } else {
      // The branch vanished between the check and the delete: success.
      outcome.branchGone = true;
    }
  } else {
    // A missing local branch is already-clean: success, not an error.
    outcome.branchGone = true;
  }

  if (sessionExists) {
    try {
      rmSync(sessionDir, { recursive: true, force: true });
      outcome.sessionGone = true;
      outcome.acted = true;
    } catch {
      outcome.error = `cannot delete session directory ${sessionDir}`;
    }
  } else {
    outcome.sessionGone = true;
  }

  return outcome;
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

  // pollOnce runs one evidence-gated cycle: collect minimal evidence, clean
  // up merged issues, diff the evidence against the persisted file, and run
  // the manager LLM cycle only when the gate fires. The observed evidence is
  // written before the manager cycle so manager-written wake-up signals
  // persist until the next poll's rewrite.
  private async pollOnce(): Promise<void> {
    const agentLogin = await this.resolveAgentLogin();
    const { evidence: fresh, branches } = this.collectEvidence();

    // Post-merge cleanup is deterministic and system-owned: a merged PR ends
    // the workflow for its issue regardless of the gate. A merged PR closes
    // its linked issue, which drops the issue out of the open-issue scope, so
    // cleanup also covers merged branches the parser reports outside `issues`.
    for (const [key, issue] of Object.entries(fresh.issues)) {
      if (issue.pr?.merged) {
        await this.cleanupAfterMerge(Number(key));
      }
    }
    for (const key of Object.keys(fresh.mergedBranches ?? {})) {
      await this.cleanupAfterMerge(Number(key));
    }

    const evidencePath = evidenceFilePath(this.config.sessionsDir);
    const previous = readEvidenceFile(evidencePath);
    const decision = evaluateGate(previous, fresh, {
      maintainers: this.config.maintainers,
      agentLogin,
    });

    if (!decision.fire) {
      console.log(
        `Poll skipped: evidence gate found no new input (${Object.keys(fresh.issues).length} in-scope issue(s))`
      );
      writeEvidenceFile(evidencePath, fresh);
      return;
    }

    console.log(`Poll fired: ${decision.reasons.join("; ")}`);
    const issues = await this.fetchIssues();
    const path = memoryFilePath(this.config.sessionsDir);
    seedMemoryFile(path);
    const memory = readMemoryFile(path);
    const branchStates: Record<number, BranchState> = {};
    for (const issue of issues) {
      if (isInScopeIssue(issue.labels)) {
        const local = branches[issue.number];
        branchStates[issue.number] = { exists: local?.exists ?? false };
      }
    }
    const snapshot = buildSnapshot({
      issues,
      maintainers: this.config.maintainers,
      agentLogin,
      memory,
      branchStates,
      signals: previous?.signals,
      evidence: fresh,
    });
    writeEvidenceFile(evidencePath, fresh);
    await this.runManagerCycle(snapshot);
  }

  // collectEvidence fetches the minimal GraphQL evidence for one poll and
  // merges in the local git branch evidence (shas). It also returns the
  // per-issue branch records so callers can build branch states without
  // re-reading git for the same branches.
  private collectEvidence(): {
    evidence: Evidence;
    branches: Record<number, LocalBranchEvidence>;
  } {
    const response = JSON.parse(
      this.ghApi("/graphql", {
        method: "POST",
        input: {
          query: buildEvidenceQuery(),
          variables: {
            owner: this.config.githubOwner,
            name: this.config.githubRepo,
          },
        },
      })
    ) as unknown;
    const evidence = parseEvidenceResponse(response);
    const branches: Record<number, LocalBranchEvidence> = {};
    for (const key of Object.keys(evidence.issues)) {
      const issueNumber = Number(key);
      branches[issueNumber] = readBranchEvidence(
        this.config.repoPath,
        issueNumber
      );
    }
    return { evidence: mergeBranchEvidence(evidence, branches), branches };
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
  private async runManagerCycle(snapshot: ManagerSnapshot): Promise<void> {
    const systemPrompt = buildManagerSystemPrompt({
      snapshot,
      githubOwner: this.config.githubOwner,
      githubRepo: this.config.githubRepo,
      proxyUrl: this.config.proxyUrl,
      memoryPath: resolve(memoryFilePath(this.config.sessionsDir)),
      evidencePath: resolve(evidenceFilePath(this.config.sessionsDir)),
    });

    const { runtime, managerModel } = await this.createModelRuntime();
    const resourceLoader = await this.createManagerResourceLoader(systemPrompt);
    const { session } = await createAgentSession({
      cwd: this.config.repoPath,
      sessionManager: SessionManager.inMemory(this.config.repoPath),
      modelRuntime: runtime,
      resourceLoader,
      model: managerModel,
      customTools: [createDelegateTool(this.createManagerToolDeps(snapshot))],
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

  // createManagerToolDeps builds the delegate tool's dependencies for one
  // cycle: worker creation and a guard that refuses delegations the snapshot
  // proves are unjustified (waiting on maintainer).
  private createManagerToolDeps(snapshot: ManagerSnapshot): ManagerToolDeps {
    return {
      createWorkerSession: (issueNumber) => this.createWorkerSession(issueNumber),
      guardDelegation: (issueNumber) => {
        const issue = snapshot.issues.find(
          (candidate) => candidate.number === issueNumber
        );
        return issue ? delegationGuardReason(issue) : null;
      },
    };
  }

  // createWorkerSession builds the per-issue worker session the manager
  // delegates to: main model, persistent session directory, issue attribution
  // on provider requests, and the worker system prompt carrying the hard rules.
  private async createWorkerSession(issueNumber: number): Promise<WorkerSession> {
    const sessionDir = join(this.config.sessionsDir, String(issueNumber));
    if (!existsSync(sessionDir)) {
      mkdirSync(sessionDir, { recursive: true });
    }
    const sessionManager = SessionManager.create(this.config.repoPath, sessionDir);
    const { runtime, model } = await this.createModelRuntime();
    const resourceLoader = await this.createWorkerResourceLoader(issueNumber);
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
      if (isInScopeIssue(issue.labels)) {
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
      id: comment.id,
      author: comment.user?.login ?? "",
      body: comment.body,
      createdAt: comment.created_at,
    }));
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

  // Builds an inline extension that tags every provider request of the
  // session with the issue's attribution header.
  private createIssueAttributionExtension(issueNumber: number): ExtensionFactory {
    return createAttributionExtensionFactory(issueNumber);
  }

  // createWorkerResourceLoader builds the worker session's resource loader:
  // the issue-attribution extension (so the proxy can attribute requests to
  // the issue) plus the worker system-prompt extension (so the worker always
  // carries the branch, local-git-only, one-task-at-a-time, and trust rules
  // regardless of what the manager's task prompt says).
  private async createWorkerResourceLoader(
    issueNumber: number
  ): Promise<DefaultResourceLoader> {
    const workerRules = buildWorkerSystemPrompt({
      issueNumber,
      githubOwner: this.config.githubOwner,
      githubRepo: this.config.githubRepo,
      proxyUrl: this.config.proxyUrl,
    });
    const loader = new DefaultResourceLoader({
      cwd: this.config.repoPath,
      agentDir: getAgentDir(),
      extensionFactories: [
        this.createIssueAttributionExtension(issueNumber),
        createWorkerSystemPromptExtension(workerRules),
      ],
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

  // cleanupAfterMerge is the TS-gated post-merge mechanism: it runs when a
  // poll observes a merged PR for an issue, never on manager initiative. It is
  // idempotent and silent when there is nothing left to clean up — merged PRs
  // stay merged, so later polls must not log or error.
  private async cleanupAfterMerge(issueNumber: number): Promise<void> {
    const outcome = cleanupIssueBranch(
      this.config.repoPath,
      this.config.sessionsDir,
      issueNumber
    );
    if (outcome.error) {
      console.log(
        `Post-merge cleanup for issue #${issueNumber} incomplete: ${outcome.error}`
      );
      return;
    }
    if (!outcome.acted) {
      return;
    }
    if (outcome.branchGone) {
      console.log(`Deleted local branch issue-${issueNumber}`);
    }
    if (outcome.sessionGone) {
      console.log(`Deleted session directory for issue #${issueNumber}`);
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

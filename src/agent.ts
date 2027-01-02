import { execSync, execFileSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  createAgentSession,
  SessionManager,
  ModelRuntime,
  DefaultResourceLoader,
  getAgentDir,
  type ExtensionFactory,
} from "@earendil-works/pi-coding-agent";
import {
  AgentConfig,
  DEFAULT_MODEL_CONTEXT_WINDOW,
  DEFAULT_MODEL_MAX_TOKENS,
} from "./config.js";
import {
  effectiveWaitMs,
  isFeatureEnabled,
  loadFlags,
  type PollingFlags,
} from "./flags.js";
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
import { WebhookListener, type WebhookDelivery } from "./webhook.js";
import {
  FileWebhookQueue,
  InFlightRegistry,
  IssueEventQueue,
  type QueuedWebhookItem,
} from "./webhook-queue.js";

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

export class Agent {
  private config: AgentConfig;
  private running = false;
  private agentLogin: string | null = null;
  // Webhook intake state: the durable file-based pending queue, per-issue
  // delivery queues, the in-flight registry backing the cancellation guard,
  // and the smee listener (null when the listener is not configured, disabled,
  // or failed to build).
  private webhookQueue: FileWebhookQueue;
  private issueQueues = new IssueEventQueue();
  private inFlight = new InFlightRegistry();
  private webhookListener: WebhookListener | null = null;

  constructor(config: AgentConfig) {
    this.config = config;
    this.webhookQueue = new FileWebhookQueue(
      join(this.config.sessionsDir, "webhook-pending"),
      join(this.config.sessionsDir, "webhook-processed.json")
    );
  }

  // currentFlags reads openspec-agent.json from the repository root at the
  // top of each cycle so toggle, frequency, and webhook changes take effect
  // without a restart. A missing or malformed file falls back to defaults
  // (all features on, configured poll interval, no webhook listener).
  private currentFlags(): PollingFlags {
    return loadFlags(this.config.repoPath, this.config.pollIntervalMs);
  }

  async run(): Promise<void> {
    this.running = true;
    // Startup recovery: handle any deliveries a previous run persisted to the
    // pending folder but never processed (interruption, crash, restart).
    try {
      await this.recoverPendingWebhooks();
    } catch (err) {
      console.error("Webhook pending recovery error:", err);
    }
    while (this.running) {
      const flags = this.currentFlags();
      await this.syncWebhookListener(flags);
      if (flags.pollIntervalMs > 0 && isFeatureEnabled(flags, "polling")) {
        try {
          await this.pollOnce();
        } catch (err) {
          console.error("Agent poll error:", err);
        }
      } else if (flags.pollIntervalMs === 0) {
        console.log("Polling is off (pollIntervalMs: 0); skipping this cycle");
      } else {
        console.log("Polling feature is disabled by flags; skipping this cycle");
      }
      await new Promise((resolve) => setTimeout(resolve, effectiveWaitMs(flags)));
    }
    await this.stopWebhookListener();
  }

  stop(): void {
    this.running = false;
    // Best-effort clean shutdown of the webhook listener; the run loop also
    // stops it when it exits.
    void this.stopWebhookListener();
  }

  // syncWebhookListener starts the smee listener when the environment
  // configures it (WEBHOOK_SMEE_URL / WEBHOOK_SECRET) and the `webhook`
  // feature flag is on, and stops it when either turns off. The listener is
  // re-evaluated every cycle so flag toggles apply without a restart.
  // Connection failures are logged inside the listener and never crash the
  // agent: polling keeps running.
  private async syncWebhookListener(flags: PollingFlags): Promise<void> {
    const smeeUrl = process.env.WEBHOOK_SMEE_URL?.trim();
    const webhookSecret = process.env.WEBHOOK_SECRET;
    const desired =
      Boolean(smeeUrl) &&
      Boolean(webhookSecret) &&
      isFeatureEnabled(flags, "webhook");
    if (desired && this.webhookListener === null && smeeUrl && webhookSecret) {
      const listener = new WebhookListener({
        smeeUrl,
        webhookSecret,
        owner: this.config.githubOwner,
        repo: this.config.githubRepo,
        maintainers: this.config.maintainers,
        onDelivery: (delivery) => {
          void this.handleWebhookDelivery(delivery).catch((err) =>
            console.error("Webhook delivery handling error:", err)
          );
        },
        onConnectionError: (err) =>
          console.error(
            "Webhook listener connection failure; continuing with polling:",
            err
          ),
      });
      this.webhookListener = listener;
      try {
        await listener.start();
      } catch (err) {
        // start() swallows connection failures internally; a throw here means
        // the listener could not be built at all. Degrade to polling.
        console.error("Webhook listener failed to start:", err);
        this.webhookListener = null;
      }
    } else if (!desired && this.webhookListener !== null) {
      await this.stopWebhookListener();
    }
  }

  private async stopWebhookListener(): Promise<void> {
    if (this.webhookListener === null) {
      return;
    }
    const listener = this.webhookListener;
    this.webhookListener = null;
    try {
      await listener.stop();
    } catch (err) {
      console.error("Webhook listener failed to stop cleanly:", err);
    }
  }

  // handleWebhookDelivery persists an accepted delivery into the durable
  // pending folder first — so an interruption before or during processing
  // never loses the update — then evaluates the cancellation guard against
  // any in-flight action for the issue and schedules the queue drain. A
  // delivery whose message id is already pending or processed is skipped
  // (idempotent redelivery handling).
  private async handleWebhookDelivery(delivery: WebhookDelivery): Promise<void> {
    const queued = await this.webhookQueue.enqueue({
      messageId: delivery.messageId,
      timestamp: Date.now(),
      delivery,
    });
    if (!queued) {
      console.log(
        `Webhook delivery ${delivery.messageId} for issue #${delivery.issueNumber} is already pending or processed; skipping (idempotent)`
      );
      return;
    }

    // Cancellation guard: a newer update cancels the in-flight action for
    // this issue only when the session's issue number, branch, and head sha
    // all match current state; otherwise the update queues normally.
    const branch = readBranchEvidence(this.config.repoPath, delivery.issueNumber);
    const canceled = this.inFlight.requestCancellation(delivery.issueNumber, {
      branchExists: branch.exists,
      headSha: branch.localSha ?? branch.remoteSha,
    });
    if (canceled) {
      console.log(
        `Webhook update for issue #${delivery.issueNumber} cancels the in-flight action (identifiers match)`
      );
    }

    this.scheduleWebhookDelivery(delivery);
  }

  // recoverPendingWebhooks scans the durable pending folder on startup and
  // schedules every pending task for processing, oldest first. Items are
  // marked processed once their cycle completes, so a restart never
  // re-processes them.
  private async recoverPendingWebhooks(): Promise<void> {
    const pending: QueuedWebhookItem[] = await this.webhookQueue.listPending();
    if (pending.length === 0) {
      return;
    }
    console.log(
      `Recovering ${pending.length} pending webhook delivery(ies) from the pending folder`
    );
    for (const item of pending) {
      this.scheduleWebhookDelivery(item.delivery);
    }
  }

  // scheduleWebhookDelivery enqueues a delivery into its issue's queue and
  // drains it: one evidence-gated cycle per delivery, serial per issue, and
  // the item is marked processed in the durable queue once its cycle
  // completes. Queues are independent: this never blocks or cancels another
  // issue's work, and the drain never runs concurrent cycles for one issue.
  private scheduleWebhookDelivery(delivery: WebhookDelivery): void {
    const issueNumber = delivery.issueNumber;
    this.issueQueues.enqueue(delivery);

    void this.issueQueues
      .processNext(issueNumber, async () => {
        try {
          await this.runWebhookCycle(issueNumber);
        } finally {
          try {
            await this.webhookQueue.markProcessed(delivery.messageId);
          } catch (err) {
            console.error(
              `Failed to mark webhook delivery ${delivery.messageId} processed:`,
              err
            );
          }
        }
      })
      .catch((err) =>
        console.error(`Webhook cycle error for issue #${issueNumber}:`, err)
      );
  }

  // runWebhookCycle runs one evidence-gated cycle for a webhook update: it
  // records the in-flight identifiers, checks cooperative cancellation at the
  // cycle's safe point, and runs the evidence-gated poll. The queued update
  // drives the next cycle when the current one was canceled.
  private async runWebhookCycle(issueNumber: number): Promise<void> {
    if (this.inFlight.isCancellationRequested(issueNumber)) {
      this.inFlight.end(issueNumber);
      console.log(
        `Webhook cycle for issue #${issueNumber} canceled by a newer update`
      );
      return;
    }
    const branch = readBranchEvidence(this.config.repoPath, issueNumber);
    const headSha = branch.localSha ?? branch.remoteSha ?? "";
    this.inFlight.begin(issueNumber, `issue-${issueNumber}`, headSha);
    try {
      await this.pollOnce(
        () => this.inFlight.isCancellationRequested(issueNumber)
      );
    } finally {
      this.inFlight.end(issueNumber);
    }
  }

  // pollOnce runs one evidence-gated cycle: collect the deterministic
  // evidence report, diff it against the persisted file via the gate, and run
  // the manager LLM cycle when the gate fires. TypeScript interprets nothing:
  // the snapshot carries the previous report (lastEvidence) and the fresh one
  // (currentEvidence), and the manager compares them to decide every action —
  // delegations, waits, and post-merge cleanup targets alike. The observed
  // evidence is written before the manager cycle so manager-written wake-up
  // signals persist until the next poll's rewrite. When shouldAbort is
  // provided, the cycle checks it at its safe point (after evidence
  // collection, before the manager cycle) and stops there when a newer
  // update has canceled it.
  private async pollOnce(shouldAbort?: () => boolean): Promise<void> {
    const agentLogin = await this.resolveAgentLogin();
    const { evidence: fresh, branches } = this.collectEvidence();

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

    // Safe point: a newer webhook update may have canceled this cycle
    // cooperatively; the queued update drives the next cycle instead.
    if (shouldAbort !== undefined && shouldAbort()) {
      console.log(
        "Poll cycle canceled by a newer update; the queued update drives the next cycle"
      );
      writeEvidenceFile(evidencePath, fresh);
      return;
    }

    const memoryPath = memoryFilePath(this.config.sessionsDir);
    seedMemoryFile(memoryPath);
    const memory = readMemoryFile(memoryPath);

    const issues = await this.fetchIssues();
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
      lastEvidence: previous,
      currentEvidence: fresh,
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
      sessionsDir: resolve(this.config.sessionsDir),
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
  // The session continues the issue's most recent persisted session
  // (SessionManager.continueRecent), so later stages and review-loop reruns
  // start from the prior stage's compacted context; an issue with no persisted
  // session starts a new one.
  private async createWorkerSession(issueNumber: number): Promise<WorkerSession> {
    const sessionDir = join(this.config.sessionsDir, String(issueNumber));
    if (!existsSync(sessionDir)) {
      mkdirSync(sessionDir, { recursive: true });
    }
    const sessionManager = SessionManager.continueRecent(
      this.config.repoPath,
      sessionDir
    );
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
        // Environment-configurable (MODEL_CONTEXT_WINDOW / MODEL_MAX_TOKENS)
        // so the SDK's compaction and truncation track the real model.
        contextWindow:
          this.config.modelContextWindow ?? DEFAULT_MODEL_CONTEXT_WINDOW,
        maxTokens: this.config.modelMaxTokens ?? DEFAULT_MODEL_MAX_TOKENS,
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
}

export function createAgent(config?: Partial<AgentConfig>): Agent {
  const defaultConfig: AgentConfig = {
    repoPath: process.cwd(),
    githubOwner: "",
    githubRepo: "",
    maintainers: [],
    sessionsDir: ".pi/sessions",
    pollIntervalMs: 3_600_000,
    proxyUrl: "http://proxy:8080",
    ...config,
  };
  return new Agent(defaultConfig);
}

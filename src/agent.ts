import { execSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";

export interface AgentConfig {
  repoPath: string;
  repoUrl: string;
  labels: {
    propose: string;
    apply: string;
  };
  sessionsDir: string;
  pollIntervalMs: number;
}

export interface Issue {
  number: number;
  title: string;
  body: string;
  labels: string[];
  comments: Comment[];
}

export interface Comment {
  author: string;
  body: string;
  createdAt: string;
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
    for (const issue of issues) {
      await this.processIssue(issue);
    }
  }

  private async fetchIssues(): Promise<Issue[]> {
    const labels = [this.config.labels.propose, this.config.labels.apply].join(
      ","
    );
    const cmd = `gh issue list --repo "${this.config.repoUrl}" --label "${labels}" --json number,title,body,labels,comments`;
    const output = execSync(cmd, {
      cwd: this.config.repoPath,
      encoding: "utf8",
    });
    return JSON.parse(output);
  }

  private async processIssue(issue: Issue): Promise<void> {
    const sessionDir = join(this.config.sessionsDir, String(issue.number));
    const hasPropose = issue.labels.includes(this.config.labels.propose);
    const hasApply = issue.labels.includes(this.config.labels.apply);

    if (hasApply && !this.hasSession(sessionDir)) {
      await this.applyChanges(issue, sessionDir);
      return;
    }

    if (hasPropose) {
      await this.ensureSession(sessionDir);
      await this.propose(issue, sessionDir);
      await this.watchIssue(issue, sessionDir);
    }
  }

  private hasSession(sessionDir: string): boolean {
    return existsSync(sessionDir);
  }

  private async ensureSession(sessionDir: string): Promise<void> {
    if (!existsSync(sessionDir)) {
      mkdirSync(sessionDir, { recursive: true });
    }
  }

  private async propose(issue: Issue, _sessionDir: string): Promise<void> {
    const branch = `agent/issue-${issue.number}`;
    this.createBranch(branch);
    await this.runOpenSpecPropose(issue, branch);
    this.commentOnIssue(
      issue,
      `Proposal started on branch \`${branch}\`.`
    );
  }

  private async watchIssue(issue: Issue, sessionDir: string): Promise<void> {
    const maintainerComments = issue.comments.filter((c) =>
      this.isMaintainer(c.author)
    );
    for (const comment of maintainerComments) {
      await this.handleMaintainerComment(comment, issue, sessionDir);
    }
  }

  private async handleMaintainerComment(
    comment: Comment,
    _issue: Issue,
    sessionDir: string
  ): Promise<void> {
    await this.updateProposal(comment, sessionDir);
  }

  private async applyChanges(issue: Issue, sessionDir: string): Promise<void> {
    const branch = `agent/issue-${issue.number}`;
    this.createBranch(branch);
    await this.runOpenSpecApply(sessionDir);
    this.commitChanges(branch, `apply: resolve issue #${issue.number}`);
    this.pushBranch(branch);
    this.createDraftPR(issue, branch);
  }

  private createBranch(branch: string): void {
    execSync(`git checkout -b ${branch}`, {
      cwd: this.config.repoPath,
      encoding: "utf8",
    });
  }

  private async runOpenSpecPropose(
    _issue: Issue,
    _branch: string
  ): Promise<void> {
    execSync("openspec propose", {
      cwd: this.config.repoPath,
      encoding: "utf8",
    });
  }

  private async runOpenSpecApply(_sessionDir: string): Promise<void> {
    execSync("openspec apply", {
      cwd: this.config.repoPath,
      encoding: "utf8",
    });
  }

  private async updateProposal(
    _comment: Comment,
    _sessionDir: string
  ): Promise<void> {
    execSync("openspec update change", {
      cwd: this.config.repoPath,
      encoding: "utf8",
    });
  }

  private commentOnIssue(issue: Issue, body: string): void {
    execSync(
      `gh issue comment "${issue.number}" --body "${body}" --repo "${this.config.repoUrl}"`,
      { cwd: this.config.repoPath, encoding: "utf8" }
    );
  }

  private commitChanges(_branch: string, message: string): void {
    execSync("git add -A", { cwd: this.config.repoPath, encoding: "utf8" });
    execSync(`git commit -m "${message}"`, {
      cwd: this.config.repoPath,
      encoding: "utf8",
    });
  }

  private pushBranch(branch: string): void {
    execSync(`git push -u origin ${branch}`, {
      cwd: this.config.repoPath,
      encoding: "utf8",
    });
  }

  private createDraftPR(issue: Issue, branch: string): void {
    execSync(
      `gh pr create --base main --head ${branch} --title "Apply: issue #${issue.number}" --body "Resolves #${issue.number}" --draft --repo "${this.config.repoUrl}"`,
      { cwd: this.config.repoPath, encoding: "utf8" }
    );
  }

  private isMaintainer(_author: string): boolean {
    return true;
  }
}

export function createAgent(config?: Partial<AgentConfig>): Agent {
  const defaultConfig: AgentConfig = {
    repoPath: process.cwd(),
    repoUrl: "",
    labels: {
      propose: "agent:propose",
      apply: "agent:apply",
    },
    sessionsDir: join(process.cwd(), ".pi", "sessions"),
    pollIntervalMs: 60_000,
    ...config,
  };
  return new Agent(defaultConfig);
}

export interface AgentConfig {
  repoPath: string;
  githubOwner: string;
  githubRepo: string;
  maintainers: string[];
  sessionsDir: string;
  pollIntervalMs: number;
  proxyUrl: string;
  modelName?: string;
  smallModelName?: string;
}

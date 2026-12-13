export interface AgentConfig {
  repoPath: string;
  repoUrl: string;
  maintainers: string[];
  sessionsDir: string;
  pollIntervalMs: number;
  proxyUrl: string;
  modelName?: string;
  smallModelName?: string;
}

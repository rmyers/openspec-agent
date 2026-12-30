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
  // Model geometry registered with the SDK for every model served through
  // the proxy; unset values fall back to the defaults below.
  modelContextWindow?: number;
  modelMaxTokens?: number;
}

export const DEFAULT_MODEL_CONTEXT_WINDOW = 128_000;
export const DEFAULT_MODEL_MAX_TOKENS = 8_192;

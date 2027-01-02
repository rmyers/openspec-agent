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
  // Webhook intake settings, read once at startup from WEBHOOK_SMEE_URL and
  // WEBHOOK_SECRET. When either is missing or empty, no listener starts and
  // the agent runs on polling alone.
  webhookSmeeUrl?: string;
  webhookSecret?: string;
}

export const DEFAULT_MODEL_CONTEXT_WINDOW = 128_000;
export const DEFAULT_MODEL_MAX_TOKENS = 8_192;

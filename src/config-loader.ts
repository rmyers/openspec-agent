import {
  AgentConfig,
  DEFAULT_MODEL_CONTEXT_WINDOW,
  DEFAULT_MODEL_MAX_TOKENS,
} from "./config.js";

// parsePositiveIntEnv parses an optional environment variable as a positive
// integer. Unset values silently use the fallback; present but malformed or
// non-positive values log that they were ignored and also use the fallback,
// so a typo never fails startup. Kept pure (aside from logging) so it can be
// unit-tested.
export function parsePositiveIntEnv(
  value: string | undefined,
  name: string,
  fallback: number
): number {
  if (value === undefined || value.trim() === "") {
    return fallback;
  }
  const trimmed = value.trim();
  if (!/^\d+$/.test(trimmed)) {
    console.warn(
      `${name}="${value}" is not a positive integer; ignoring and using default ${fallback}`
    );
    return fallback;
  }
  const parsed = Number(trimmed);
  if (parsed <= 0) {
    console.warn(
      `${name}="${value}" is not a positive integer; ignoring and using default ${fallback}`
    );
    return fallback;
  }
  return parsed;
}

export function loadConfigFromEnv(env: NodeJS.ProcessEnv): AgentConfig {
  const githubOwner = env.GITHUB_OWNER;
  if (!githubOwner) {
    throw new Error("GITHUB_OWNER environment variable is required");
  }

  const githubRepo = env.GITHUB_REPO;
  if (!githubRepo) {
    throw new Error("GITHUB_REPO environment variable is required");
  }

  const maintainersStr = env.MAINTAINERS;
  if (!maintainersStr) {
    throw new Error("MAINTAINERS environment variable is required");
  }

  const maintainers = maintainersStr.split(",").map((m) => m.trim());

  const pollIntervalStr = env.POLL_INTERVAL;
  const pollIntervalMs = pollIntervalStr ? parseInt(pollIntervalStr, 10) : 3_600_000;

  const proxyUrl = env.PROXY_URL || "http://proxy:8080";

  const repoPath = env.REPO_PATH || process.cwd();
  const sessionsDir = env.SESSIONS_DIR || ".pi/sessions";

  const modelName = env.MODEL_NAME || undefined;
  const smallModelName = env.SMALL_MODEL_NAME || undefined;

  const modelContextWindow = parsePositiveIntEnv(
    env.MODEL_CONTEXT_WINDOW,
    "MODEL_CONTEXT_WINDOW",
    DEFAULT_MODEL_CONTEXT_WINDOW
  );
  const modelMaxTokens = parsePositiveIntEnv(
    env.MODEL_MAX_TOKENS,
    "MODEL_MAX_TOKENS",
    DEFAULT_MODEL_MAX_TOKENS
  );

  // Webhook intake settings: read once at startup. Missing or empty values
  // leave the listener off and the agent runs on polling alone. The secret
  // is used byte-for-byte for HMAC validation, so it is not trimmed.
  const webhookSmeeUrl = env.WEBHOOK_SMEE_URL?.trim() || undefined;
  const webhookSecret = env.WEBHOOK_SECRET || undefined;

  return {
    repoPath,
    githubOwner,
    githubRepo,
    maintainers,
    sessionsDir,
    pollIntervalMs,
    proxyUrl,
    modelName,
    smallModelName,
    modelContextWindow,
    modelMaxTokens,
    webhookSmeeUrl,
    webhookSecret,
  };
}

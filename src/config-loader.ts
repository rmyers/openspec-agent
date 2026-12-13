import { AgentConfig } from "./config.js";

export function loadConfigFromEnv(env: NodeJS.ProcessEnv): AgentConfig {
  const repoUrl = env.REPO_URL;
  if (!repoUrl) {
    throw new Error("REPO_URL environment variable is required");
  }

  const maintainersStr = env.MAINTAINERS;
  if (!maintainersStr) {
    throw new Error("MAINTAINERS environment variable is required");
  }

  const maintainers = maintainersStr.split(",").map((m) => m.trim());

  const pollIntervalStr = env.POLL_INTERVAL;
  const pollIntervalMs = pollIntervalStr ? parseInt(pollIntervalStr, 10) : 60_000;

  const proxyUrl = env.PROXY_URL || "http://proxy:8080";

  const repoPath = env.REPO_PATH || process.cwd();
  const sessionsDir = env.SESSIONS_DIR || ".pi/sessions";

  const modelName = env.MODEL_NAME || undefined;
  const smallModelName = env.SMALL_MODEL_NAME || undefined;

  return {
    repoPath,
    repoUrl,
    maintainers,
    sessionsDir,
    pollIntervalMs,
    proxyUrl,
    modelName,
    smallModelName,
  };
}

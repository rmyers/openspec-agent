import { AgentConfig } from "./config.js";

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
  const pollIntervalMs = pollIntervalStr ? parseInt(pollIntervalStr, 10) : 60_000;

  const proxyUrl = env.PROXY_URL || "http://proxy:8080";

  const repoPath = env.REPO_PATH || process.cwd();
  const sessionsDir = env.SESSIONS_DIR || ".pi/sessions";

  const modelName = env.MODEL_NAME || undefined;
  const smallModelName = env.SMALL_MODEL_NAME || undefined;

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
  };
}

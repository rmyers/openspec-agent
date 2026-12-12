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

  return {
    repoPath: process.cwd(),
    repoUrl,
    maintainers,
    sessionsDir: ".pi/sessions",
    pollIntervalMs,
    proxyUrl,
  };
}

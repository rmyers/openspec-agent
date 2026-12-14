import { AgentConfig } from "./config.js";

export function resolveManagerModelName(
  config: Pick<AgentConfig, "modelName" | "smallModelName">
): string {
  if (!config.modelName) {
    throw new Error(
      "MODEL_NAME environment variable is required to run Pi SDK sessions"
    );
  }
  return config.smallModelName ?? config.modelName;
}

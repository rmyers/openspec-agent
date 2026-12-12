import { loadConfigFromEnv } from "./config-loader.js";
import { createAgent } from "./agent.js";

async function main() {
  try {
    const config = loadConfigFromEnv(process.env);
    const agent = createAgent(config);
    await agent.run();
  } catch (error) {
    console.error("Failed to start agent:", error instanceof Error ? error.message : error);
    process.exit(1);
  }
}

main();

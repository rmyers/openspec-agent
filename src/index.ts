import { createAgent } from "./agent.js";

const agent = createAgent();

await agent.run().catch((err) => {
  console.error("Agent fatal error:", err);
  process.exit(1);
});

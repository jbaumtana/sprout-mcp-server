#!/usr/bin/env node
import { createHttpServer } from "./http-server.js";
import { setupSprout } from "./setup.js";

async function main(): Promise<void> {
  const accessKey = process.env.MCP_ACCESS_KEY ?? "";
  const port = Number(process.env.PORT ?? 3000);
  const context = await setupSprout();
  createHttpServer(context, accessKey).listen(port, () => {
    console.error(`Sprout Social MCP Server listening on port ${port} at /mcp`);
  });
}

main().catch((error) => {
  console.error("Fatal error:", error.message);
  process.exit(1);
});

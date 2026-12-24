#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { setupSprout } from "./setup.js";
import { SERVER_VERSION } from "./constants.js";
import { registerSproutTools } from "./tools/catalog.js";

async function main(): Promise<void> {
  // 1. Create MCP server (always starts, even without auth)
  const server = new McpServer({
    name: "sprout-mcp-server",
    version: SERVER_VERSION,
  });

  // 2. Authenticate and find the customer
  const { client, defaultCustomerId, authenticated } = await setupSprout();

  // 4. Register the tools
  registerSproutTools(server, client, defaultCustomerId, authenticated);

  // 5. Connect stdio transport
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("Sprout Social MCP Server running via stdio");
}

main().catch((error) => {
  console.error("Fatal error:", error.message);
  process.exit(1);
});

process.on("SIGINT", () => {
  console.error("Sprout Social MCP Server shutting down (SIGINT)");
  process.exit(0);
});

process.on("SIGTERM", () => {
  console.error("Sprout Social MCP Server shutting down (SIGTERM)");
  process.exit(0);
});

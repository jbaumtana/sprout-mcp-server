#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createAuthProvider, SproutAuthError, type AuthProvider } from "./services/auth.js";
import { createApiClient } from "./services/api-client.js";
import { SERVER_VERSION } from "./constants.js";
import { registerSproutTools } from "./tools/catalog.js";
import type { SproutApiResponse, SproutCustomer } from "./types.js";
import { resolveApiKey } from "./op-fallback.js";
import {
  captureFatalError,
  captureToolError,
  errorReportingEnabled,
  flushErrorReporting,
  initErrorReporting,
} from "./error-reporting.js";
import { instrumentToolErrors } from "./services/tool-errors.js";

class MissingAuthProvider implements AuthProvider {
  async getToken(): Promise<string> {
    throw new SproutAuthError(
      "Sprout Social MCP server is not authenticated. Set SPROUT_API_TOKEN, set SPROUT_CLIENT_ID + SPROUT_CLIENT_SECRET + SPROUT_ORG_ID, or run sprout-mcp-login."
    );
  }
}

async function main(): Promise<void> {
  // 0. Optional Sentry reporting; a no-op unless SENTRY_DSN is set.
  await initErrorReporting({ release: `sprout-mcp-server@${SERVER_VERSION}` });
  if (errorReportingEnabled()) {
    process.on("uncaughtException", (error) => {
      console.error("Uncaught exception:", error);
      captureFatalError("uncaughtException", error);
      exitAfterFlush(1);
    });
    process.on("unhandledRejection", (reason) => {
      console.error("Unhandled promise rejection:", reason);
      captureFatalError("unhandledRejection", reason);
      exitAfterFlush(1);
    });
  }

  // 1. Create MCP server (always starts, even without auth)
  const server = new McpServer({
    name: "sprout-mcp-server",
    version: SERVER_VERSION,
  });
  if (errorReportingEnabled()) instrumentToolErrors(server, captureToolError);

  // 2. Resolve credentials from 1Password if not already set
  resolveApiKey("SPROUT_API_TOKEN", "op://Development/Sprout API Token/credential");
  resolveApiKey("SPROUT_CLIENT_ID", "op://Development/Sprout OAuth Client/client_id");
  resolveApiKey("SPROUT_CLIENT_SECRET", "op://Development/Sprout OAuth Client/client_secret");
  resolveApiKey("SPROUT_ORG_ID", "op://Development/Sprout OAuth Client/org_id");

  // 3. Check authentication
  const auth = createAuthProvider();
  let authenticated = !!auth;

  // 3. Set up API client and discover customer when authentication is present.
  // Missing auth still registers the full tool catalog so tools remain discoverable.
  const client = createApiClient(auth ?? new MissingAuthProvider());
  let defaultCustomerId = 0;

  const envCustomerId = process.env.SPROUT_CUSTOMER_ID;
  if (envCustomerId) {
    defaultCustomerId = parseInt(envCustomerId, 10);
    if (isNaN(defaultCustomerId)) {
      throw new Error(`Invalid SPROUT_CUSTOMER_ID: "${envCustomerId}" is not a number.`);
    }
    console.error(`Using customer ID from env: ${defaultCustomerId}`);
  } else if (authenticated) {
    try {
      const response = await client.get<SproutApiResponse<SproutCustomer>>(
        "/v1/metadata/client"
      );
      const customers = response.data;

      if (customers.length === 0) {
        throw new Error("No customers found for this token.");
      } else if (customers.length === 1) {
        defaultCustomerId = customers[0]!.customer_id;
        console.error(`Auto-discovered customer: ${customers[0]!.name} (${defaultCustomerId})`);
      } else {
        const list = customers
          .map((c) => `  - ${c.customer_id}: ${c.name}`)
          .join("\n");
        throw new Error(
          `Multiple customers found. Set SPROUT_CUSTOMER_ID to one of:\n${list}`
        );
      }
    } catch (error) {
      // A missing, expired, revoked, or rejected login must not stop the server.
      // Tools stay discoverable and their calls return the setup guidance.
      const status =
        typeof error === "object" && error !== null
          ? (error as { response?: { status?: number } }).response?.status
          : undefined;
      // Sprout answers bad credentials with 400 or 401, and a token without the
      // right scope with 403.
      const rejectedCredentials = status === 400 || status === 401 || status === 403;
      if (!(error instanceof SproutAuthError) && !rejectedCredentials) throw error;
      const message =
        error instanceof SproutAuthError ? error.message : "Sprout rejected the configured credentials.";
      // Several SproutAuthError messages already name the server; do not repeat it.
      console.error(
        message.startsWith("Sprout Social MCP Server") ? message : `Sprout Social MCP Server: ${message}`
      );
      console.error(
        "Registering all tools in discovery-only mode until authentication is configured."
      );
      defaultCustomerId = 0;
      authenticated = false;
    }
  } else {
    console.error("Sprout Social MCP Server: no authentication configured. Registering all tools in discovery-only mode.");
  }

  // 4. Register all tools
  registerSproutTools(server, client, defaultCustomerId, authenticated);

  // 5. Connect stdio transport
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("Sprout Social MCP Server running via stdio");
}

// Exit after a bounded Sentry flush; without SENTRY_DSN the flush is a
// resolved no-op and the process exits immediately as before.
function exitAfterFlush(code: number): void {
  void flushErrorReporting(2000).finally(() => process.exit(code));
}

main().catch((error) => {
  console.error("Fatal error:", error.message);
  exitAfterFlush(1);
});

process.on("SIGINT", () => {
  console.error("Sprout Social MCP Server shutting down (SIGINT)");
  exitAfterFlush(0);
});

process.on("SIGTERM", () => {
  console.error("Sprout Social MCP Server shutting down (SIGTERM)");
  exitAfterFlush(0);
});

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ApiClient } from "../services/api-client.js";
import { registerAnalyticsTools } from "./analytics.js";
import { registerMetadataTools } from "./metadata.js";

export const SPROUT_TOOL_NAMES = [
  "sprout_auth_status",
  "sprout_list_customers",
  "sprout_list_profiles",
  "sprout_get_profile_analytics",
  "sprout_get_post_analytics",
  "sprout_compile_performance_report",
  "sprout_compare_profiles",
] as const;

export const SPROUT_TOOL_COUNT = SPROUT_TOOL_NAMES.length;

export function authStatusMessage(authenticated: boolean): string {
  if (authenticated) {
    return "✅ Sprout Social MCP server is authenticated and the read-only analytics tools are registered.";
  }

  return "⚠️ Sprout Social MCP server is running but not authenticated.\n\n" +
    "There are two ways to connect:\n\n" +
    "Option A, token or machine auth (best for unattended automation):\n" +
    "  • Static API token:  SPROUT_API_TOKEN=your-token\n" +
    "  • OAuth M2M:         SPROUT_CLIENT_ID + SPROUT_CLIENT_SECRET + SPROUT_ORG_ID\n\n" +
    "Option B, sign in with Sprout (best for a person):\n" +
    "  1. Set SPROUT_CLIENT_ID (no client secret needed because this flow uses PKCE).\n" +
    "  2. From your clone of this repository, run `npm run login`\n" +
    "     and sign in at Sprout's login page in your browser. Your session is saved\n" +
    "     locally and refreshed automatically.\n\n" +
    "The analytics tools are still listed, but they will fail until authentication is configured.";
}

export function registerSproutTools(
  server: McpServer,
  client: ApiClient,
  defaultCustomerId: number,
  authenticated: boolean
): void {
  server.tool(
    "sprout_auth_status",
    "Check Sprout Social authentication status and get setup instructions",
    {},
    async () => ({
      content: [{
        type: "text" as const,
        text: authStatusMessage(authenticated),
      }],
    })
  );

  registerMetadataTools(server, client, defaultCustomerId);
  registerAnalyticsTools(server, client, defaultCustomerId);
}

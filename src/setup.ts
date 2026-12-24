import { createAuthProvider, SproutAuthError, type AuthProvider } from "./services/auth.js";
import { createApiClient, type ApiClient } from "./services/api-client.js";
import type { SproutApiResponse, SproutCustomer } from "./types.js";

class MissingAuthProvider implements AuthProvider {
  async getToken(): Promise<string> {
    throw new SproutAuthError(
      "Sprout Social MCP server is not authenticated. Set SPROUT_API_TOKEN, set SPROUT_CLIENT_ID + SPROUT_CLIENT_SECRET + SPROUT_ORG_ID, or run sprout-mcp-login."
    );
  }
}

export interface SproutContext {
  client: ApiClient;
  defaultCustomerId: number;
  authenticated: boolean;
}

/** Build the API client and find the customer ID. Shared by both transports. */
export async function setupSprout(): Promise<SproutContext> {
  // 1. Check authentication
  const auth = createAuthProvider();
  let authenticated = !!auth;

  // 2. Set up API client and discover customer when authentication is present.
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

  return { client, defaultCustomerId, authenticated };
}

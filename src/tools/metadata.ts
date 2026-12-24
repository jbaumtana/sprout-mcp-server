import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ApiClient } from "../services/api-client.js";
import { formatAsTable, formatOutput, truncateIfNeeded, safeToolCall } from "../services/formatter.js";
import { ResponseFormatSchema, CustomerIdSchema } from "../schemas/common.js";
import type {
  SproutApiResponse,
  SproutCustomer,
  SproutProfile,
  ToolResponse,
  ResponseFormat,
} from "../types.js";

interface FormatParams {
  response_format: ResponseFormat;
}

export async function handleListCustomers(
  client: ApiClient,
  params: FormatParams
): Promise<ToolResponse> {
  const response = await client.get<SproutApiResponse<SproutCustomer>>("/v1/metadata/client");
  const text = formatOutput(response.data, params.response_format, (data) =>
    formatAsTable(data, ["customer_id", "name"])
  );
  return { content: [{ type: "text" as const, text: truncateIfNeeded(text) }] };
}

export async function handleListProfiles(
  client: ApiClient,
  customerId: number,
  params: FormatParams
): Promise<ToolResponse> {
  const response = await client.get<SproutApiResponse<SproutProfile>>(
    `/v1/${customerId}/metadata/customer`
  );
  const text = formatOutput(response.data, params.response_format, (data) =>
    formatAsTable(data, [
      "customer_profile_id",
      "network_type",
      "name",
      "native_name",
      "native_id",
    ])
  );
  return { content: [{ type: "text" as const, text: truncateIfNeeded(text) }] };
}

const TOOL_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: true,
} as const;

export function registerMetadataTools(
  server: McpServer,
  client: ApiClient,
  defaultCustomerId: number
): void {
  server.registerTool(
    "sprout_list_customers",
    {
      title: "List Customers",
      description: "List customer IDs and names accessible to your token.",
      inputSchema: z
        .object({
          response_format: ResponseFormatSchema,
        })
        .strict(),
      annotations: TOOL_ANNOTATIONS,
    },
    async (params) => safeToolCall(() =>
      handleListCustomers(client, { response_format: params.response_format })
    )
  );

  server.registerTool(
    "sprout_list_profiles",
    {
      title: "List Profiles",
      description: "List social profiles with network type and native name.",
      inputSchema: z
        .object({
          customer_id: CustomerIdSchema,
          response_format: ResponseFormatSchema,
        })
        .strict(),
      annotations: TOOL_ANNOTATIONS,
    },
    async (params) => safeToolCall(() => {
      const cid = params.customer_id ?? defaultCustomerId;
      return handleListProfiles(client, cid, { response_format: params.response_format });
    })
  );
}

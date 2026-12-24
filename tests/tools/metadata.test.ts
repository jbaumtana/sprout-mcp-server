import { describe, it, expect, vi } from "vitest";
import type { ApiClient } from "../../src/services/api-client.js";
import {
  handleListCustomers,
  handleListProfiles,
} from "../../src/tools/metadata.js";

function mockApiClient(data: unknown): ApiClient {
  return {
    get: vi.fn().mockResolvedValue({ data }),
    post: vi.fn(),
  };
}

describe("handleListCustomers", () => {
  it("calls GET /v1/metadata/client and returns data", async () => {
    const client = mockApiClient([{ customer_id: 123, name: "Acme Corp" }]);
    const result = await handleListCustomers(client, { response_format: "json" });
    expect(client.get).toHaveBeenCalledWith("/v1/metadata/client");
    expect(result.content[0]!.text).toContain("123");
  });
});

describe("handleListProfiles", () => {
  it("calls correct endpoint with customer_id", async () => {
    const client = mockApiClient([
      { customer_profile_id: 1, network_type: "instagram", name: "Test" },
    ]);
    const result = await handleListProfiles(client, 999, { response_format: "json" });
    expect(client.get).toHaveBeenCalledWith("/v1/999/metadata/customer");
    expect(result.content[0]!.text).toContain("instagram");
  });

  it("includes native_id in markdown table columns", async () => {
    const client = mockApiClient([
      { customer_profile_id: 1, network_type: "twitter", name: "Acme", native_name: "acmecorp", native_id: "42793960" },
    ]);
    const result = await handleListProfiles(client, 999, { response_format: "markdown" });
    expect(result.content[0]!.text).toContain("native_id");
    expect(result.content[0]!.text).toContain("42793960");
  });
});

import { describe, it, expect, vi } from "vitest";
import { assertAllowedRequest, createApiClient } from "../../src/services/api-client.js";

describe("read-only request allowlist", () => {
  it.each([
    ["get", "/v1/metadata/client"],
    ["get", "/v1/123/metadata/customer"],
    ["post", "/v1/123/analytics/profiles"],
    ["post", "/v1/123/analytics/posts"],
  ])("allows %s %s", (method, path) => {
    expect(() => assertAllowedRequest(method, path)).not.toThrow();
  });

  it.each([
    ["post", "/v1/123/messages"],
    ["post", "/v1/123/listening/topics/abc/messages"],
    ["post", "/v1/123/cases/filter"],
    ["post", "/v1/123/publishing/posts"],
    ["post", "/v1/123/media/"],
    ["get", "/v1/123/metadata/customer/users"],
    ["delete", "/v1/123/analytics/posts"],
    ["post", "/v1/123/analytics/posts/../../publishing/posts"],
    ["post", "https://example.com/v1/123/analytics/posts"],
  ])("blocks %s %s", (method, path) => {
    expect(() => assertAllowedRequest(method, path)).toThrow("Blocked");
  });

  it("blocks a disallowed request before asking for a token", async () => {
    const getToken = vi.fn().mockResolvedValue("unused");
    const client = createApiClient({ getToken });
    await expect(client.post("/v1/123/publishing/posts", {})).rejects.toThrow("Blocked");
    expect(getToken).not.toHaveBeenCalled();
  });
});

import { describe, it, expect, vi } from "vitest";
import type { ApiClient } from "../../src/services/api-client.js";
import { handleGetMessages, handleGetAllMessages } from "../../src/tools/messages.js";

function mockApiClient(responseData: unknown, paging = {}): ApiClient {
  return {
    get: vi.fn(),
    getWithPolling: vi.fn(),
    post: vi.fn().mockResolvedValue({ data: responseData, paging }),
    postFormData: vi.fn(),
  };
}

describe("handleGetMessages", () => {
  it("builds filters from profile_ids and date range", async () => {
    const client = mockApiClient([]);
    await handleGetMessages(client, 999, {
      profile_ids: [123],
      start_date: "2024-01-01",
      end_date: "2024-02-01",
      response_format: "json",
    });

    expect(client.post).toHaveBeenCalledWith(
      "/v1/999/messages",
      expect.objectContaining({
        filters: expect.arrayContaining([
          "customer_profile_id.eq(123)",
          "created_time.in(2024-01-01...2024-02-01)",
        ]),
      })
    );
  });

  it("uses page_cursor for pagination", async () => {
    const client = mockApiClient([]);
    await handleGetMessages(client, 999, {
      cursor: "abc123==",
      response_format: "json",
    });

    expect(client.post).toHaveBeenCalledWith(
      "/v1/999/messages",
      expect.objectContaining({
        page_cursor: "abc123==",
      })
    );
  });

  it("passes message_ids as filter when provided", async () => {
    const client = mockApiClient([]);
    await handleGetMessages(client, 999, {
      message_ids: ["msg-1", "msg-2"],
      response_format: "json",
    });

    expect(client.post).toHaveBeenCalledWith(
      "/v1/999/messages",
      expect.objectContaining({
        filters: ["message_id.eq(msg-1, msg-2)"],
      })
    );
  });

  it("includes group_id filter", async () => {
    const client = mockApiClient([]);
    await handleGetMessages(client, 999, {
      group_id: 55,
      response_format: "json",
    });

    expect(client.post).toHaveBeenCalledWith(
      "/v1/999/messages",
      expect.objectContaining({
        filters: expect.arrayContaining(["group_id.eq(55)"]),
      })
    );
  });

  it("returns error when only start_date provided without end_date", async () => {
    const client = mockApiClient([]);
    const result = await handleGetMessages(client, 999, {
      start_date: "2024-01-01",
      response_format: "json",
    });
    expect(result.isError).toBe(true);
    expect(result.content[0]!.text).toContain("Both start_date and end_date");
    expect(client.post).not.toHaveBeenCalled();
  });

  it("includes language_codes as array filter", async () => {
    const client = mockApiClient([]);
    await handleGetMessages(client, 999, {
      language_codes: ["en", "es", "fr"],
      response_format: "json",
    });

    expect(client.post).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        filters: expect.arrayContaining([
          "language_code.eq(en, es, fr)",
        ]),
      })
    );
  });

  it("includes from_guids filter", async () => {
    const client = mockApiClient([]);
    await handleGetMessages(client, 999, {
      from_guids: ["guid-1", "guid-2"],
      response_format: "json",
    });

    expect(client.post).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        filters: expect.arrayContaining([
          "from.guid.eq(guid-1, guid-2)",
        ]),
      })
    );
  });

  it("returns error when only action_last_update_start provided without end", async () => {
    const client = mockApiClient([]);
    const result = await handleGetMessages(client, 999, {
      action_last_update_start: "2024-01-01",
      response_format: "json",
    });
    expect(result.isError).toBe(true);
    expect(result.content[0]!.text).toContain("action_last_update_start and action_last_update_end");
    expect(client.post).not.toHaveBeenCalled();
  });

  it("includes action_last_update_time filter", async () => {
    const client = mockApiClient([]);
    await handleGetMessages(client, 999, {
      action_last_update_start: "2024-01-01",
      action_last_update_end: "2024-02-01",
      response_format: "json",
    });

    expect(client.post).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        filters: expect.arrayContaining([
          "action_last_update_time.in(2024-01-01...2024-02-01)",
        ]),
      })
    );
  });

  it("includes sort order in request", async () => {
    const client = mockApiClient([]);
    await handleGetMessages(client, 999, {
      sort_order: "asc",
      response_format: "json",
    });

    expect(client.post).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        sort: ["created_time:asc"],
      })
    );
  });

  it("defaults sort to created_time:desc", async () => {
    const client = mockApiClient([]);
    await handleGetMessages(client, 999, {
      response_format: "json",
    });

    expect(client.post).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        sort: ["created_time:desc"],
      })
    );
  });
});

describe("handleGetAllMessages", () => {
  it("auto-paginates until max_records is hit", async () => {
    const client = {
      get: vi.fn(),
      getWithPolling: vi.fn(),
      post: vi.fn()
        .mockResolvedValueOnce({ data: [{ id: "m1" }], paging: { next_cursor: "c1" } })
        .mockResolvedValueOnce({ data: [{ id: "m2" }], paging: {} }),
      postFormData: vi.fn(),
    };

    const result = await handleGetAllMessages(client, 999, {
      start_date: "2024-01-01",
      end_date: "2024-01-10",
      max_records: 5,
      response_format: "json",
    });

    expect(client.post).toHaveBeenCalledTimes(2);
    const parsed = JSON.parse(result.content[0]!.text);
    expect(parsed.length).toBe(2);
  });
});

describe("message tables", () => {
  const message = {
    created_time: "2024-01-02T00:00:00Z",
    post_type: "TWEET",
    customer_profile_id: "123",
    from: { screen_name: "someone" },
    text: "x".repeat(300),
  };
  const range = { start_date: "2024-01-01", end_date: "2024-02-01" };

  it.each([
    ["sprout_get_messages", (c: ApiClient) => handleGetMessages(c, 999, { ...range, response_format: "markdown" })],
    ["sprout_get_all_messages", (c: ApiClient) => handleGetAllMessages(c, 999, { ...range, max_records: 10, response_format: "markdown" })],
  ])("%s requests and shows sender and text by default", async (_name, run) => {
    const client = mockApiClient([message]);
    const result = await run(client);

    expect(client.post).toHaveBeenCalledWith(
      "/v1/999/messages",
      expect.objectContaining({ fields: expect.arrayContaining(["from", "text"]) })
    );
    expect(result.content[0]!.text).toContain("someone");
    expect(result.content[0]!.text).toContain(`${"x".repeat(200)}…`);
    expect(result.content[0]!.text).not.toContain("x".repeat(201));
  });
});

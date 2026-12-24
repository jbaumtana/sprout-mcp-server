// Sentry reporting must never carry Sprout Social data. These tests run the
// real @sentry/node client against a loopback DSN and inspect the raw
// envelopes.
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { homedir } from "node:os";
import { gunzipSync } from "node:zlib";
import { AxiosError, AxiosHeaders } from "axios";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import * as reporting from "../../src/error-reporting.js";
import { SproutAuthError } from "../../src/services/auth.js";
import type { ApiClient } from "../../src/services/api-client.js";
import { instrumentToolErrors } from "../../src/services/tool-errors.js";
import { registerSproutTools } from "../../src/tools/catalog.js";

// Synthetic private strings that must never appear in an envelope.
const POST_TEXT = "Synthetic post sentinel about a secret launch";
const MESSAGE = "synthetic customer message sentinel 4417";
const TOKEN = "fake-bearer-token-a";

const envelopes: string[] = [];
let sink: Server;
let enabled = false;

beforeAll(async () => {
  delete process.env.SENTRY_DSN;
  sink = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk) => chunks.push(chunk));
    request.on("end", () => {
      let body = Buffer.concat(chunks);
      if (request.headers["content-encoding"] === "gzip") body = gunzipSync(body);
      envelopes.push(body.toString("utf8"));
      response.writeHead(200, { "content-type": "application/json" }).end("{}");
    });
  });
  await new Promise<void>((resolve) => sink.listen(0, "127.0.0.1", resolve));
  enabled = await reporting.initErrorReporting({
    env: { SENTRY_DSN: `http://publickey@127.0.0.1:${(sink.address() as AddressInfo).port}/1` },
    release: "sprout-mcp-server@0.0.0-test",
  });
});

afterAll(async () => {
  await new Promise<void>((resolve) => sink.close(() => resolve()));
});

beforeEach(() => {
  envelopes.length = 0;
});

function eventsFrom(raw: string): any[] {
  return raw.split("\n").filter(Boolean).map((line) => JSON.parse(line)).filter((item) => item.exception);
}

// An axios failure that carries the request config (token, post body) and a
// response body echoing private content, as a real Sprout failure would.
function axiosFailure(status: number | null): AxiosError {
  const config = {
    url: `/v1/1/publishing/posts?text=${encodeURIComponent(POST_TEXT)}`,
    headers: new AxiosHeaders({ Authorization: `Bearer ${TOKEN}` }),
    data: JSON.stringify({ text: POST_TEXT }),
  } as any;
  const response = status === null ? undefined : ({ status, statusText: "x", headers: {}, config, data: { error: MESSAGE } } as any);
  return new AxiosError(`Request failed: ${POST_TEXT}`, status === null ? "ECONNRESET" : "ERR_BAD_RESPONSE", config, {}, response);
}

async function callTool(error: unknown, name: string, args: Record<string, unknown>) {
  const fail = async () => { throw error; };
  const client: ApiClient = { get: fail, post: fail };
  const server = new McpServer({ name: "sprout-mcp-server", version: "0.0.0-test" });
  instrumentToolErrors(server, reporting.captureToolError);
  registerSproutTools(server, client, 1, true);
  const mcp = new Client({ name: "sentry-scrub-test", version: "1.0.0" });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverTransport), mcp.connect(clientTransport)]);
  try {
    return await mcp.callTool({ name, arguments: args });
  } finally {
    await mcp.close();
  }
}

describe("Sentry error reporting", () => {
  it("scrubEvent drops request, user, extra, breadcrumbs, and unsafe tags and contexts", () => {
    const event = reporting.scrubEvent({
      message: `Post ${POST_TEXT}`,
      request: { data: { text: POST_TEXT } },
      user: { ip_address: "203.0.113.9", email: "someone@example.com" },
      extra: { args: { text: POST_TEXT } },
      breadcrumbs: [{ message: MESSAGE }],
      server_name: "someones-laptop",
      tags: { tool: "sprout_get_post_analytics", text: POST_TEXT, source: `x ${MESSAGE}` },
      contexts: { runtime: { name: "node" }, app: { message: MESSAGE } },
      exception: { values: [{ type: "TypeError", value: `bad ${POST_TEXT}`, mechanism: { type: "generic", data: { m: MESSAGE } }, stacktrace: { frames: [{ filename: "/Users/someone/project/index.js", vars: { m: MESSAGE }, context_line: MESSAGE }] } }] },
    });
    const text = JSON.stringify(event);
    for (const secret of [POST_TEXT, MESSAGE, "203.0.113.9", "someone@example.com", "someones-laptop"]) {
      expect(text.includes(secret), `event still contains ${secret}`).toBe(false);
    }
    expect(event.tags).toEqual({ tool: "sprout_get_post_analytics" });
    expect(Object.keys(event.contexts)).toEqual(["runtime"]);
    expect(event.exception.values[0].value).toBe(reporting.SCRUBBED_MESSAGE);
  });

  it("never takes stack frames or paths from message text", () => {
    const safe = reporting.sanitizeError(new Error(`lookup failed\n    at /Users/x/secret.js:1:1\n    at ${POST_TEXT} (${MESSAGE}:2:3)`));
    for (const secret of ["/Users/x/secret.js", "secret.js", POST_TEXT, MESSAGE]) {
      expect(safe.stack?.includes(secret), `stack still contains ${secret}`).toBe(false);
    }
    expect(safe.stack).toMatch(/\n\s+at /);
    expect(reporting.relativeFramePath("C:\\Users\\someone\\Documents\\launch plan.js")).toBe("launch plan.js");
    expect(reporting.relativeFramePath("C:\\Users\\someone\\AppData\\npm-cache\\_npx\\abc\\node_modules\\axios\\index.js")).toBe("app:///node_modules/axios/index.js");
    expect(reporting.relativeFramePath(new URL("../../dist/index.js", import.meta.url).pathname)).toBe("app:///dist/index.js");
  });

  it("reports a network failure by tool name with no post content, messages, or token", async () => {
    expect(enabled).toBe(true);
    const result = await callTool(axiosFailure(null), "sprout_get_post_analytics", { profile_ids: [1], start_date: "2024-01-01", end_date: "2024-01-31", guid_cursor: POST_TEXT });
    expect(result.isError).toBe(true);
    expect(await reporting.flushErrorReporting(5000)).toBe(true);

    const raw = envelopes.join("\n");
    const events = eventsFrom(raw);
    expect(events, raw).toHaveLength(1);
    const [event] = events;
    for (const secret of [POST_TEXT, "Synthetic", MESSAGE, TOKEN, "api.sproutsocial.com", "publishing", homedir()]) {
      expect(raw.includes(secret), `envelope contains ${secret}`).toBe(false);
    }
    expect(event.tags.tool).toBe("sprout_get_post_analytics");
    expect(event.tags.source).toBe("tool_handler");
    expect(event.exception.values[0].type).toBe("AxiosError");
    expect(event.exception.values[0].value).toBe(reporting.SCRUBBED_MESSAGE);
    const frames = event.exception.values[0].stacktrace?.frames ?? [];
    expect(frames.length).toBeGreaterThan(0);
    expect(frames.every((frame: any) => /^(app:\/\/\/|node:)/.test(frame.filename))).toBe(true);
    expect(event.user).toBeUndefined();
    expect(event.request).toBeUndefined();
    expect(event.server_name).toBeUndefined();
    expect(event.release).toBe("sprout-mcp-server@0.0.0-test");
  });

  it("does not report auth or 4xx failures, and reports 5xx with its status", async () => {
    for (const error of [new SproutAuthError("not authenticated"), axiosFailure(401), axiosFailure(400), axiosFailure(503)]) {
      expect((await callTool(error, "sprout_list_profiles", {})).isError).toBe(true);
    }
    expect(await reporting.flushErrorReporting(5000)).toBe(true);
    const raw = envelopes.join("\n");
    const events = eventsFrom(raw);
    expect(events, raw).toHaveLength(1);
    expect(events[0].tags).toMatchObject({ tool: "sprout_list_profiles", source: "sprout_api", http_status: "503" });
    expect(raw.includes(POST_TEXT)).toBe(false);
    expect(raw.includes(MESSAGE)).toBe(false);
  });
});

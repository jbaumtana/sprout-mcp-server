import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { createHttpServer } from "../../src/http-server.js";

const KEY = "k".repeat(32);
const context = {
  client: { get: vi.fn(), getWithPolling: vi.fn(), post: vi.fn(), postFormData: vi.fn() },
  defaultCustomerId: 999,
  authenticated: true,
};

describe("HTTP server", () => {
  let server: Server;
  let base: string;

  beforeAll(async () => {
    server = createHttpServer(context, KEY);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => new Promise((resolve) => server.close(resolve)));

  it("refuses to start with a short key", () => {
    expect(() => createHttpServer(context, "")).toThrow("at least 32");
    expect(() => createHttpServer(context, "k".repeat(31))).toThrow("at least 32");
  });

  it.each([
    ["no key", undefined],
    ["a wrong key", `Bearer ${"x".repeat(32)}`],
    ["a key without Bearer", KEY],
  ])("rejects a request with %s", async (_name, authorization) => {
    const response = await fetch(`${base}/mcp`, {
      method: "POST",
      headers: authorization ? { authorization } : {},
      body: "{}",
    });
    expect(response.status).toBe(401);
  });

  it("lists the tools for a client with the key", async () => {
    const client = new Client({ name: "test", version: "1" });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), {
      requestInit: { headers: { Authorization: `Bearer ${KEY}` } },
    }));
    expect((await client.listTools()).tools).toHaveLength(28);
    await client.close();
  });

  it("answers the health check without a key and other methods with 405", async () => {
    expect((await fetch(`${base}/healthz`)).status).toBe(200);
    const response = await fetch(`${base}/mcp`, { headers: { authorization: `Bearer ${KEY}` } });
    expect(response.status).toBe(405);
  });
});

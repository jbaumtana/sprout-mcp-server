import { createHash, timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { SERVER_VERSION } from "./constants.js";
import { registerSproutTools } from "./tools/catalog.js";
import type { SproutContext } from "./setup.js";

export const MIN_KEY_LENGTH = 32;
const MAX_BODY_BYTES = 1_000_000;

const digest = (value: string) => createHash("sha256").update(value).digest();

function reply(res: ServerResponse, status: number, message: string, headers: Record<string, string> = {}): void {
  res.writeHead(status, { "Content-Type": "application/json", ...headers });
  res.end(JSON.stringify({ message }));
}

async function readJson(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY_BYTES) throw new RangeError("Request body too large");
    chunks.push(chunk as Buffer);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

/**
 * Serve the Sprout tools over Streamable HTTP at /mcp.
 * Every MCP request must carry "Authorization: Bearer <accessKey>".
 */
export function createHttpServer(context: SproutContext, accessKey: string): Server {
  if (accessKey.length < MIN_KEY_LENGTH) {
    throw new Error(`MCP_ACCESS_KEY must be at least ${MIN_KEY_LENGTH} characters.`);
  }
  const expected = digest(`Bearer ${accessKey}`);

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const path = req.url?.split("?")[0];
    if (path === "/healthz") return reply(res, 200, "ok");
    if (path !== "/mcp") return reply(res, 404, "Not found");

    if (!timingSafeEqual(digest(req.headers.authorization ?? ""), expected)) {
      return reply(res, 401, "Unauthorized", { "WWW-Authenticate": "Bearer" });
    }
    // Stateless: no sessions, so there is nothing for GET or DELETE to act on.
    if (req.method !== "POST") return reply(res, 405, "Method not allowed", { Allow: "POST" });

    let body: unknown;
    try {
      body = await readJson(req);
    } catch (error) {
      return error instanceof RangeError
        ? reply(res, 413, "Request body too large")
        : reply(res, 400, "Invalid JSON");
    }

    const server = new McpServer({ name: "sprout-mcp-server", version: SERVER_VERSION });
    registerSproutTools(server, context.client, context.defaultCustomerId, context.authenticated);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    res.on("close", () => {
      void transport.close();
      void server.close();
    });
    await server.connect(transport);
    await transport.handleRequest(req, res, body);
  }

  return createServer((req, res) => {
    handle(req, res).catch((error: unknown) => {
      console.error("Request failed:", error instanceof Error ? error.message : "unknown error");
      if (!res.headersSent) reply(res, 500, "Internal error");
      else res.end();
    });
  });
}

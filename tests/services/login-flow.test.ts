import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

vi.mock("axios");

import { buildAuthorizeUrl, createLoginFlow, type LoginFlow } from "../../src/services/login-flow.js";

const redir = "http://localhost:3999/callback";
const state = "expected-state";

let flow: LoginFlow | null = null;
let port = 0;
let workingDir = "";
let tokenPath = "";

async function startFlow(options: Partial<Parameters<typeof createLoginFlow>[0]> = {}) {
  flow = createLoginFlow({
    port: 0,
    state,
    redirectUri: redir,
    clientId: "client-id",
    verifier: "verifier",
    tokenEndpoint: "https://identity.example.test/token",
    tokenPath,
    exchange: async () => ({ access_token: "access", refresh_token: "refresh", expires_in: 3600 }),
    ...options,
  });
  port = await flow.start();
  return flow;
}

async function hit(pathAndQuery: string): Promise<Response> {
  return fetch(`http://127.0.0.1:${port}${pathAndQuery}`);
}

function readSession(): any {
  return JSON.parse(fs.readFileSync(tokenPath, "utf-8"));
}

describe("buildAuthorizeUrl", () => {
  it("encodes every value and requests the offline_access scope", () => {
    const url = buildAuthorizeUrl({
      authorizationEndpoint: "https://identity.example.test/authorize",
      clientId: "id with space&plus",
      redirectUri: "http://localhost:3000/callback",
      state: "abc123",
      challenge: "challenge_value",
    });

    const query = new URL(url).searchParams;
    expect(query.get("client_id")).toBe("id with space&plus");
    expect(query.get("redirect_uri")).toBe("http://localhost:3000/callback");
    expect(query.get("scope")).toBe("openid offline_access");
    expect(query.get("response_type")).toBe("code");
    expect(query.get("code_challenge_method")).toBe("S256");
    expect(query.get("code_challenge")).toBe("challenge_value");
  });
});

describe("createLoginFlow", () => {
  beforeEach(() => {
    workingDir = fs.mkdtempSync(path.join(os.tmpdir(), "sprout-login-flow-"));
    tokenPath = path.join(workingDir, "session.json");
  });

  afterEach(async () => {
    await flow?.close();
    flow = null;
    fs.rmSync(workingDir, { recursive: true, force: true });
  });

  it("saves the session owner-only and settles on success", async () => {
    await startFlow();

    const response = await hit(`/callback?code=auth-code&state=${state}`);
    expect(response.status).toBe(200);

    await expect(flow!.outcome).resolves.toEqual({ status: "success", refreshTokenSaved: true });
    const saved = readSession();
    expect(saved.access_token).toBe("access");
    expect(saved.refresh_token).toBe("refresh");
    expect(saved.client_id).toBe("client-id");
    expect(fs.statSync(tokenPath).mode & 0o777).toBe(0o600);
  });

  it("never writes a client secret to the session file", async () => {
    await startFlow({ clientSecret: "confidential-secret" });

    await hit(`/callback?code=auth-code&state=${state}`);
    await flow!.outcome;

    expect(fs.readFileSync(tokenPath, "utf-8")).not.toContain("confidential-secret");
  });

  it("settles with denied when Sprout reports a refused consent", async () => {
    await startFlow();

    const response = await hit(`/callback?error=access_denied&error_description=User+denied&state=${state}`);
    expect(response.status).toBe(400);

    await expect(flow!.outcome).resolves.toEqual({ status: "denied", description: "User denied" });
    expect(fs.existsSync(tokenPath)).toBe(false);
  });

  it("settles with denied when the callback carries no code", async () => {
    await startFlow();

    const response = await hit(`/callback?state=${state}`);
    expect(response.status).toBe(400);

    await expect(flow!.outcome).resolves.toMatchObject({ status: "denied" });
  });

  it("settles with state-mismatch and saves nothing", async () => {
    await startFlow();

    const response = await hit(`/callback?code=auth-code&state=wrong-state`);
    expect(response.status).toBe(400);

    await expect(flow!.outcome).resolves.toEqual({ status: "state-mismatch" });
    expect(fs.existsSync(tokenPath)).toBe(false);
  });

  it("settles with exchange-failed and saves nothing when the token endpoint rejects the code", async () => {
    await startFlow({
      exchange: async () => {
        throw Object.assign(new Error("Request failed with status code 401"), {
          response: { status: 401, data: { error: "invalid_grant" } },
        });
      },
    });

    const response = await hit(`/callback?code=bad-code&state=${state}`);
    expect(response.status).toBe(500);

    await expect(flow!.outcome).resolves.toMatchObject({ status: "exchange-failed" });
    expect(fs.existsSync(tokenPath)).toBe(false);
  });

  it("answers a second callback without re-running the exchange", async () => {
    const exchange = vi.fn().mockResolvedValue({ access_token: "access", refresh_token: "refresh" });
    await startFlow({ exchange });

    await hit(`/callback?code=auth-code&state=${state}`);
    await flow!.outcome;
    const repeat = await hit(`/callback?code=auth-code&state=${state}`);

    expect(repeat.status).toBe(400);
    expect(exchange).toHaveBeenCalledTimes(1);
  });

  it("serves 404 for anything but the callback path", async () => {
    await startFlow();

    expect((await hit("/favicon.ico")).status).toBe(404);
  });

  it("rejects instead of throwing when the port is already taken", async () => {
    await startFlow();
    const takenPort = port;

    const second = createLoginFlow({
      port: takenPort,
      state,
      redirectUri: `http://localhost:${takenPort}/callback`,
      clientId: "client-id",
      verifier: "verifier",
      tokenEndpoint: "https://identity.example.test/token",
      tokenPath,
    });

    await expect(second.start()).rejects.toMatchObject({ code: "EADDRINUSE" });
    await second.close();
  });
});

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
  it("sends every required parameter, correctly encoded", () => {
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
    // State and PKCE are the protections against a forged callback; both must ride along.
    expect(query.get("state")).toBe("abc123");
    expect(query.get("code_challenge")).toBe("challenge_value");
    expect(query.get("code_challenge_method")).toBe("S256");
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

  it("exchanges the code with the verifier and no secret for a public client", async () => {
    const exchange = vi.fn().mockResolvedValue({ access_token: "access", refresh_token: "refresh" });
    await startFlow({ exchange });

    await hit(`/callback?code=auth-code&state=${state}`);
    await flow!.outcome;

    const params = exchange.mock.calls[0]![0] as URLSearchParams;
    expect(params.get("grant_type")).toBe("authorization_code");
    expect(params.get("code")).toBe("auth-code");
    expect(params.get("code_verifier")).toBe("verifier");
    expect(params.get("redirect_uri")).toBe(redir);
    expect(params.get("client_id")).toBe("client-id");
    expect(params.get("client_secret")).toBeNull();
  });

  it("sends the secret for a confidential client but never saves it", async () => {
    const exchange = vi.fn().mockResolvedValue({ access_token: "access", refresh_token: "refresh" });
    await startFlow({ exchange, clientSecret: "confidential-secret" });

    await hit(`/callback?code=auth-code&state=${state}`);
    await flow!.outcome;

    const params = exchange.mock.calls[0]![0] as URLSearchParams;
    expect(params.get("client_secret")).toBe("confidential-secret");
    expect(fs.readFileSync(tokenPath, "utf-8")).not.toContain("confidential-secret");
  });

  it("derives expires_at from expires_in", async () => {
    await startFlow({
      exchange: async () => ({ access_token: "access", refresh_token: "refresh", expires_in: 3600 }),
    });

    const before = Date.now();
    await hit(`/callback?code=auth-code&state=${state}`);
    await flow!.outcome;

    const expiresAt = readSession().expires_at as number;
    expect(expiresAt).toBeGreaterThanOrEqual(before + 3600_000 - 5000);
    expect(expiresAt).toBeLessThanOrEqual(Date.now() + 3600_000 + 5000);
  });

  it("reports when no refresh token came back", async () => {
    await startFlow({ exchange: async () => ({ access_token: "access" }) });

    await hit(`/callback?code=auth-code&state=${state}`);

    await expect(flow!.outcome).resolves.toEqual({ status: "success", refreshTokenSaved: false });
    expect(readSession().refresh_token).toBeUndefined();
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

  it("rejects a forged callback without ending the login", async () => {
    const exchange = vi.fn().mockResolvedValue({ access_token: "access", refresh_token: "refresh" });
    await startFlow({ exchange });

    // Any page can reach a local port; a wrong state must not abort the real login.
    const forged = await hit(`/callback?error=access_denied&state=wrong-state`);
    expect(forged.status).toBe(400);
    expect(exchange).not.toHaveBeenCalled();
    expect(fs.existsSync(tokenPath)).toBe(false);

    const real = await hit(`/callback?code=auth-code&state=${state}`);
    expect(real.status).toBe(200);
    await expect(flow!.outcome).resolves.toMatchObject({ status: "success" });
    expect(exchange).toHaveBeenCalledTimes(1);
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

  it("ignores a repeat callback after the login finished", async () => {
    const exchange = vi.fn().mockResolvedValue({ access_token: "access", refresh_token: "refresh" });
    await startFlow({ exchange });

    await hit(`/callback?code=auth-code&state=${state}`);
    await flow!.outcome;
    const repeat = await hit(`/callback?code=auth-code&state=${state}`);

    expect(repeat.status).toBe(409);
    expect(exchange).toHaveBeenCalledTimes(1);
  });

  it("redeems the code once when two callbacks arrive during the exchange", async () => {
    let open!: () => void;
    const inFlight = new Promise<void>((resolve) => {
      open = resolve;
    });
    const exchange = vi.fn(async () => {
      await inFlight;
      return { access_token: "access", refresh_token: "refresh" };
    });
    await startFlow({ exchange });

    const first = hit(`/callback?code=auth-code&state=${state}`);
    // Wait until the first callback is inside the exchange before the second lands.
    await vi.waitFor(() => expect(exchange).toHaveBeenCalledTimes(1));
    const second = await hit(`/callback?code=auth-code&state=${state}`);
    expect(second.status).toBe(409);

    open();
    expect((await first).status).toBe(200);
    await expect(flow!.outcome).resolves.toMatchObject({ status: "success" });
    expect(exchange).toHaveBeenCalledTimes(1);
  });

  it("serves 404 for anything but the callback path", async () => {
    await startFlow();

    expect((await hit("/favicon.ico")).status).toBe(404);
  });

  it("answers a malformed request instead of crashing", async () => {
    await startFlow();

    const response = await hit("//");

    expect(response.status).toBe(400);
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

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import fs from "node:fs";

vi.mock("axios");

/**
 * The 1Password fallback fills real environment variables when `op read`
 * succeeds, which is how a vault credential used to shadow a saved browser
 * session. The fake vault below stands in for `op read`.
 */
const OP_VALUES: Record<string, string> = {
  "op://Development/Sprout API Token/credential": "vault-api-token",
  "op://Development/Sprout OAuth Client/client_id": "vault-client-id",
  "op://Development/Sprout OAuth Client/client_secret": "vault-client-secret",
  "op://Development/Sprout OAuth Client/org_id": "vault-org-id",
};

vi.mock("node:child_process", () => ({
  execFileSync: vi.fn((_command: string, args: string[]) => OP_VALUES[args[1] ?? ""] ?? ""),
}));

const { isFallbackEnv, resetFallbackTracking, resolveApiKey } = await import(
  "../../src/op-fallback.js"
);
const { createAuthProvider } = await import("../../src/services/auth.js");

const FALLBACK_REFS: Array<[string, string]> = [
  ["SPROUT_API_TOKEN", "op://Development/Sprout API Token/credential"],
  ["SPROUT_CLIENT_ID", "op://Development/Sprout OAuth Client/client_id"],
  ["SPROUT_CLIENT_SECRET", "op://Development/Sprout OAuth Client/client_secret"],
  ["SPROUT_ORG_ID", "op://Development/Sprout OAuth Client/org_id"],
];

const ENV_VARS = FALLBACK_REFS.map(([envVar]) => envVar);

/** A usable saved session, matching the client ID the fake vault returns. */
const savedSession = JSON.stringify({
  client_id: "vault-client-id",
  access_token: "saved-access-token",
  refresh_token: "saved-refresh-token",
  expires_at: Date.now() + 3_600_000,
});

/** Resolve credentials the way index.ts and login.ts do at startup. */
function fillFromVault(): void {
  for (const [envVar, opRef] of FALLBACK_REFS) {
    resolveApiKey(envVar, opRef);
  }
}

describe("createAuthProvider precedence", () => {
  beforeEach(() => {
    for (const envVar of ENV_VARS) delete process.env[envVar];
    resetFallbackTracking();
  });

  afterEach(() => {
    for (const envVar of ENV_VARS) delete process.env[envVar];
    resetFallbackTracking();
    vi.restoreAllMocks();
  });

  it("prefers a saved browser session over a 1Password API token", () => {
    vi.spyOn(fs, "existsSync").mockReturnValue(true);
    vi.spyOn(fs, "readFileSync").mockReturnValue(savedSession);
    fillFromVault();

    expect(isFallbackEnv("SPROUT_API_TOKEN")).toBe(true);
    expect(createAuthProvider()!.constructor.name).toBe("OAuthUserBasedProvider");
  });

  it("prefers a saved browser session over complete 1Password machine credentials", () => {
    vi.spyOn(fs, "existsSync").mockReturnValue(true);
    vi.spyOn(fs, "readFileSync").mockReturnValue(savedSession);
    fillFromVault();

    expect(createAuthProvider()!.constructor.name).toBe("OAuthUserBasedProvider");
  });

  it("still lets an exported SPROUT_API_TOKEN win over a saved session", async () => {
    vi.spyOn(fs, "existsSync").mockReturnValue(true);
    vi.spyOn(fs, "readFileSync").mockReturnValue(savedSession);
    resolveApiKey("SPROUT_CLIENT_ID", "op://Development/Sprout OAuth Client/client_id");
    process.env.SPROUT_API_TOKEN = "exported-token";

    const provider = createAuthProvider()!;

    expect(provider.constructor.name).toBe("StaticTokenProvider");
    expect(await provider.getToken()).toBe("exported-token");
  });

  it("still lets exported machine credentials win over a saved session", () => {
    vi.spyOn(fs, "existsSync").mockReturnValue(true);
    vi.spyOn(fs, "readFileSync").mockReturnValue(savedSession);
    process.env.SPROUT_CLIENT_ID = "exported-id";
    process.env.SPROUT_CLIENT_SECRET = "exported-secret";
    process.env.SPROUT_ORG_ID = "exported-org";

    expect(createAuthProvider()!.constructor.name).toBe("OAuthM2MProvider");
  });

  it("uses a 1Password API token when no session is saved", async () => {
    vi.spyOn(fs, "existsSync").mockReturnValue(false);
    fillFromVault();

    const provider = createAuthProvider()!;

    expect(provider.constructor.name).toBe("StaticTokenProvider");
    expect(await provider.getToken()).toBe("vault-api-token");
  });

  it("uses 1Password machine credentials when no session is saved", () => {
    vi.spyOn(fs, "existsSync").mockReturnValue(false);
    fillFromVault();
    delete process.env.SPROUT_API_TOKEN;

    expect(createAuthProvider()!.constructor.name).toBe("OAuthM2MProvider");
  });

  it("falls back to a 1Password client ID for the browser flow when no session is saved", () => {
    vi.spyOn(fs, "existsSync").mockReturnValue(false);
    resolveApiKey("SPROUT_CLIENT_ID", "op://Development/Sprout OAuth Client/client_id");

    expect(createAuthProvider()!.constructor.name).toBe("OAuthUserBasedProvider");
  });

  it("ignores an expired session with no refresh token and uses vault credentials instead", async () => {
    vi.spyOn(fs, "existsSync").mockReturnValue(true);
    vi.spyOn(fs, "readFileSync").mockReturnValue(
      JSON.stringify({ access_token: "dead", expires_at: Date.now() - 3_600_000 })
    );
    fillFromVault();

    const provider = createAuthProvider()!;

    expect(provider.constructor.name).toBe("StaticTokenProvider");
    expect(await provider.getToken()).toBe("vault-api-token");
  });

  it("hands the vault secret to a saved session for the same client so a confidential client can refresh", async () => {
    vi.spyOn(fs, "existsSync").mockReturnValue(true);
    vi.spyOn(fs, "readFileSync").mockReturnValue(
      JSON.stringify({
        client_id: "vault-client-id",
        access_token: "stale",
        refresh_token: "saved-refresh-token",
        expires_at: Date.now() - 3_600_000,
      })
    );
    fillFromVault();
    vi.spyOn(fs, "writeFileSync").mockImplementation(() => {});
    vi.spyOn(fs, "chmodSync").mockImplementation(() => {});

    const axios = await import("axios");
    const mockPost = vi.fn().mockResolvedValue({
      data: { access_token: "fresh", refresh_token: "next", expires_in: 3600 },
    });
    vi.mocked(axios.default).post = mockPost;

    const provider = createAuthProvider()!;
    await provider.getToken();

    const body = mockPost.mock.calls[0]![1] as string;
    expect(body).toContain("client_id=vault-client-id");
    expect(body).toContain("client_secret=vault-client-secret");
  });

  it("does not send a vault secret that belongs to a different client", async () => {
    vi.spyOn(fs, "existsSync").mockReturnValue(true);
    vi.spyOn(fs, "readFileSync").mockReturnValue(
      JSON.stringify({
        client_id: "some-other-client",
        access_token: "stale",
        refresh_token: "saved-refresh-token",
        expires_at: Date.now() - 3_600_000,
      })
    );
    fillFromVault();
    vi.spyOn(fs, "writeFileSync").mockImplementation(() => {});
    vi.spyOn(fs, "chmodSync").mockImplementation(() => {});

    const axios = await import("axios");
    const mockPost = vi.fn().mockResolvedValue({
      data: { access_token: "fresh", refresh_token: "next", expires_in: 3600 },
    });
    vi.mocked(axios.default).post = mockPost;

    const provider = createAuthProvider()!;
    await provider.getToken();

    const body = mockPost.mock.calls[0]![1] as string;
    expect(body).toContain("client_id=some-other-client");
    expect(body).not.toContain("client_secret");
  });

  it("keeps a secret from the environment out of the session file", async () => {
    vi.spyOn(fs, "existsSync").mockReturnValue(true);
    vi.spyOn(fs, "readFileSync").mockReturnValue(
      JSON.stringify({
        client_id: "vault-client-id",
        access_token: "stale",
        refresh_token: "saved-refresh-token",
        expires_at: Date.now() - 3_600_000,
      })
    );
    fillFromVault();
    const write = vi.spyOn(fs, "writeFileSync").mockImplementation(() => {});
    vi.spyOn(fs, "chmodSync").mockImplementation(() => {});

    const axios = await import("axios");
    vi.mocked(axios.default).post = vi.fn().mockResolvedValue({
      data: { access_token: "fresh", refresh_token: "next", expires_in: 3600 },
    });

    await createAuthProvider()!.getToken();

    const written = write.mock.calls[0]![1] as string;
    expect(written).not.toContain("client_secret");
    expect(written).not.toContain("vault-client-secret");
  });

  it("returns null when nothing is configured anywhere", () => {
    vi.spyOn(fs, "existsSync").mockReturnValue(false);

    expect(createAuthProvider()).toBeNull();
  });
});

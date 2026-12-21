import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import fs from "node:fs";

vi.mock("axios");

/**
 * The 1Password fallback fills real environment variables when `op read`
 * succeeds, which is how a vault credential used to shadow a saved browser
 * session. Tests reload the modules so the tracked fallback set starts empty.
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

const FALLBACK_REFS: Array<[string, string]> = [
  ["SPROUT_API_TOKEN", "op://Development/Sprout API Token/credential"],
  ["SPROUT_CLIENT_ID", "op://Development/Sprout OAuth Client/client_id"],
  ["SPROUT_CLIENT_SECRET", "op://Development/Sprout OAuth Client/client_secret"],
  ["SPROUT_ORG_ID", "op://Development/Sprout OAuth Client/org_id"],
];

const ENV_VARS = FALLBACK_REFS.map(([envVar]) => envVar);

/**
 * Load one module graph per test. The fallback tracking lives in module state,
 * so resolveApiKey() and createAuthProvider() must come from the same instance.
 */
async function loadAuth() {
  vi.resetModules();
  const opFallback = await import("../../src/op-fallback.js");
  const auth = await import("../../src/services/auth.js");
  return { resolveApiKey: opFallback.resolveApiKey, createAuthProvider: auth.createAuthProvider };
}

/** Resolve credentials the way index.ts and login.ts do at startup. */
function fillFromVault(resolveApiKey: (envVar: string, opRef: string) => void): void {
  for (const [envVar, opRef] of FALLBACK_REFS) {
    resolveApiKey(envVar, opRef);
  }
}

describe("createAuthProvider precedence", () => {
  beforeEach(() => {
    for (const envVar of ENV_VARS) delete process.env[envVar];
  });

  afterEach(() => {
    for (const envVar of ENV_VARS) delete process.env[envVar];
    vi.restoreAllMocks();
  });

  it("prefers a saved browser session over a 1Password API token", async () => {
    vi.spyOn(fs, "existsSync").mockReturnValue(true);
    const { resolveApiKey, createAuthProvider } = await loadAuth();
    fillFromVault(resolveApiKey);

    expect(createAuthProvider()!.constructor.name).toBe("OAuthUserBasedProvider");
  });

  it("prefers a saved browser session over complete 1Password machine credentials", async () => {
    vi.spyOn(fs, "existsSync").mockReturnValue(true);
    const { resolveApiKey, createAuthProvider } = await loadAuth();
    fillFromVault(resolveApiKey);

    expect(createAuthProvider()!.constructor.name).toBe("OAuthUserBasedProvider");
  });

  it("still lets an exported SPROUT_API_TOKEN win over a saved session", async () => {
    vi.spyOn(fs, "existsSync").mockReturnValue(true);
    const { resolveApiKey, createAuthProvider } = await loadAuth();
    // Only the OAuth client comes from the vault; the API token is exported by hand.
    resolveApiKey("SPROUT_CLIENT_ID", "op://Development/Sprout OAuth Client/client_id");
    process.env.SPROUT_API_TOKEN = "exported-token";

    const provider = createAuthProvider()!;

    expect(provider.constructor.name).toBe("StaticTokenProvider");
    expect(await provider.getToken()).toBe("exported-token");
  });

  it("uses a 1Password API token when no session is saved", async () => {
    vi.spyOn(fs, "existsSync").mockReturnValue(false);
    const { resolveApiKey, createAuthProvider } = await loadAuth();
    fillFromVault(resolveApiKey);

    const provider = createAuthProvider()!;

    expect(provider.constructor.name).toBe("StaticTokenProvider");
    expect(await provider.getToken()).toBe("vault-api-token");
  });

  it("uses 1Password machine credentials when no session is saved", async () => {
    vi.spyOn(fs, "existsSync").mockReturnValue(false);
    const { resolveApiKey, createAuthProvider } = await loadAuth();
    fillFromVault(resolveApiKey);
    delete process.env.SPROUT_API_TOKEN;

    expect(createAuthProvider()!.constructor.name).toBe("OAuthM2MProvider");
  });

  it("falls back to a 1Password client ID for the browser flow when no session is saved", async () => {
    vi.spyOn(fs, "existsSync").mockReturnValue(false);
    const { resolveApiKey, createAuthProvider } = await loadAuth();
    resolveApiKey("SPROUT_CLIENT_ID", "op://Development/Sprout OAuth Client/client_id");

    expect(createAuthProvider()!.constructor.name).toBe("OAuthUserBasedProvider");
  });

  it("returns null when nothing is configured anywhere", async () => {
    vi.spyOn(fs, "existsSync").mockReturnValue(false);
    const { createAuthProvider } = await loadAuth();

    expect(createAuthProvider()).toBeNull();
  });
});

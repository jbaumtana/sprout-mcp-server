import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import { createAuthProvider } from "../../src/services/auth.js";

const ENV_VARS = ["SPROUT_API_TOKEN", "SPROUT_CLIENT_ID", "SPROUT_CLIENT_SECRET", "SPROUT_ORG_ID"];

const savedSession = JSON.stringify({
  client_id: "saved-client-id",
  access_token: "saved-access-token",
  refresh_token: "saved-refresh-token",
  expires_at: Date.now() + 3_600_000,
});

function withSavedSession(): void {
  vi.spyOn(fs, "existsSync").mockReturnValue(true);
  vi.spyOn(fs, "readFileSync").mockReturnValue(savedSession);
}

describe("createAuthProvider precedence", () => {
  beforeEach(() => {
    for (const envVar of ENV_VARS) delete process.env[envVar];
  });

  afterEach(() => {
    for (const envVar of ENV_VARS) delete process.env[envVar];
    vi.restoreAllMocks();
  });

  it("lets SPROUT_API_TOKEN win over a saved session", async () => {
    withSavedSession();
    process.env.SPROUT_API_TOKEN = "exported-token";

    expect(await createAuthProvider()!.getToken()).toBe("exported-token");
  });

  it("lets machine credentials win over a saved session", () => {
    withSavedSession();
    process.env.SPROUT_CLIENT_ID = "id";
    process.env.SPROUT_CLIENT_SECRET = "secret";
    process.env.SPROUT_ORG_ID = "org";

    expect(createAuthProvider()!.constructor.name).toBe("OAuthM2MProvider");
  });

  it("uses a saved session when only a client ID is set", async () => {
    withSavedSession();
    process.env.SPROUT_CLIENT_ID = "saved-client-id";

    expect(await createAuthProvider()!.getToken()).toBe("saved-access-token");
  });

  it("uses the browser sign-in provider for a client ID with no session", () => {
    vi.spyOn(fs, "existsSync").mockReturnValue(false);
    process.env.SPROUT_CLIENT_ID = "id";

    expect(createAuthProvider()!.constructor.name).toBe("OAuthUserBasedProvider");
  });

  it("returns null when nothing is configured", () => {
    vi.spyOn(fs, "existsSync").mockReturnValue(false);

    expect(createAuthProvider()).toBeNull();
  });
});

import axios from "axios";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { OAUTH_TOKEN_ENDPOINT } from "../constants.js";

/** Thrown when no usable Sprout credential is available; the caller must fix it. */
export class SproutAuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SproutAuthError";
  }
}

export interface AuthProvider {
  getToken(): Promise<string>;
}

interface OAuthTokenResponse {
  access_token: string;
  expires_in: number;
  token_type: string;
}

class StaticTokenProvider implements AuthProvider {
  constructor(private token: string) {}

  async getToken(): Promise<string> {
    return this.token;
  }
}

class OAuthM2MProvider implements AuthProvider {
  private cachedToken: string | null = null;
  private expiresAt = 0;
  private refreshPromise: Promise<string> | null = null;

  constructor(
    private clientId: string,
    private clientSecret: string,
    private orgId: string
  ) {}

  async getToken(): Promise<string> {
    if (this.cachedToken && Date.now() < this.expiresAt - 60_000) {
      return this.cachedToken;
    }

    if (this.refreshPromise) {
      return this.refreshPromise;
    }

    this.refreshPromise = this.refresh();
    try {
      return await this.refreshPromise;
    } catch (error) {
      this.cachedToken = null;
      this.expiresAt = 0;
      throw error;
    } finally {
      this.refreshPromise = null;
    }
  }

  private async refresh(): Promise<string> {
    const params = new URLSearchParams({
      grant_type: "client_credentials",
      client_id: this.clientId,
      client_secret: this.clientSecret,
      scope: this.orgId,
    });

    const response = await axios.post<OAuthTokenResponse>(
      OAUTH_TOKEN_ENDPOINT,
      params.toString(),
      { headers: { "Content-Type": "application/x-www-form-urlencoded" } }
    );

    this.cachedToken = response.data.access_token;
    this.expiresAt = Date.now() + response.data.expires_in * 1000;
    return this.cachedToken;
  }
}

/**
 * Write the user login file. It holds a refresh token and possibly a client
 * secret, so it is owner-only; the chmod also tightens a file an older
 * version created with the default umask.
 */
export function writeTokenFile(tokenPath: string, data: unknown): void {
  fs.writeFileSync(tokenPath, JSON.stringify(data, null, 2), { encoding: "utf-8", mode: 0o600 });
  fs.chmodSync(tokenPath, 0o600);
}

interface UserTokenData {
  client_id?: string;
  client_secret?: string;
  access_token: string;
  refresh_token: string;
  expires_at: number;
}

class OAuthUserBasedProvider implements AuthProvider {
  private cachedToken: string | null = null;
  private expiresAt = 0;
  private tokenPath: string;
  private refreshPromise: Promise<string> | null = null;

  constructor(
    private clientId?: string,
    private clientSecret?: string
  ) {
    this.tokenPath = path.join(os.homedir(), ".sprout-mcp-auth.json");
  }

  async getToken(): Promise<string> {
    if (this.cachedToken && Date.now() < this.expiresAt - 60_000) {
      return this.cachedToken;
    }

    if (this.refreshPromise) {
      return this.refreshPromise;
    }

    this.refreshPromise = this.resolveAndRefreshToken();
    try {
      return await this.refreshPromise;
    } catch (error) {
      this.cachedToken = null;
      this.expiresAt = 0;
      throw error;
    } finally {
      this.refreshPromise = null;
    }
  }

  private async resolveAndRefreshToken(): Promise<string> {
    if (!fs.existsSync(this.tokenPath)) {
      throw new SproutAuthError(
        "Sprout Social MCP Server: No user login credentials found. Please run 'sprout-mcp-login' to authenticate your personal account."
      );
    }

    let tokenData: UserTokenData;
    try {
      const content = fs.readFileSync(this.tokenPath, "utf-8");
      tokenData = JSON.parse(content);
    } catch (error: any) {
      throw new SproutAuthError(`Failed to parse token storage file: ${error.message}. Please run 'sprout-mcp-login' again.`);
    }

    if (!tokenData.access_token) {
      throw new SproutAuthError("Invalid token storage file. Please run 'sprout-mcp-login' to re-authenticate.");
    }

    const activeClientId = this.clientId || tokenData.client_id;
    const activeClientSecret = this.clientSecret || tokenData.client_secret;

    if (tokenData.expires_at && Date.now() < tokenData.expires_at - 60_000) {
      this.cachedToken = tokenData.access_token;
      this.expiresAt = tokenData.expires_at;
      return this.cachedToken;
    }

    // Sprout only returns a refresh token when the scope included offline_access.
    // Without one the session simply ends, which is a re-login, not a bad file.
    if (!tokenData.refresh_token) {
      throw new SproutAuthError(
        "Your Sprout Social session expired and cannot be renewed. Please run 'sprout-mcp-login' to sign in again."
      );
    }

    if (!activeClientId) {
      throw new SproutAuthError(
        "Sprout Social MCP Server: Missing OAuth client credentials. Please set SPROUT_CLIENT_ID (and SPROUT_CLIENT_SECRET for a confidential client), or run 'sprout-mcp-login' to re-authenticate."
      );
    }

    try {
      const params = new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: tokenData.refresh_token,
        client_id: activeClientId,
      });
      // Confidential clients include the secret; public/PKCE clients refresh
      // with the client_id alone (the secret was never issued).
      if (activeClientSecret) {
        params.set("client_secret", activeClientSecret);
      }

      const response = await axios.post<OAuthTokenResponse & { refresh_token?: string }>(
        OAUTH_TOKEN_ENDPOINT,
        params.toString(),
        { headers: { "Content-Type": "application/x-www-form-urlencoded" } }
      );

      const newAccessToken = response.data.access_token;
      const newRefreshToken = response.data.refresh_token || tokenData.refresh_token;
      const newExpiresAt = Date.now() + response.data.expires_in * 1000;

      const updatedTokenData: UserTokenData = {
        client_id: activeClientId,
        // Persist a secret only when the file already held one, so an older
        // session keeps working. A secret from the environment stays there.
        ...(tokenData.client_secret ? { client_secret: tokenData.client_secret } : {}),
        access_token: newAccessToken,
        refresh_token: newRefreshToken,
        expires_at: newExpiresAt,
      };

      writeTokenFile(this.tokenPath, updatedTokenData);

      this.cachedToken = newAccessToken;
      this.expiresAt = newExpiresAt;
      return this.cachedToken;
    } catch (error: any) {
      const status = error.response?.status;
      const data = error.response?.data;
      console.error("❌ Failed to refresh Sprout OAuth access token:", data || error.message);
      
      if (status === 400 || status === 401) {
        throw new SproutAuthError(
          "Your Sprout Social login session has expired or been revoked. Please run 'sprout-mcp-login' to re-authenticate."
        );
      }
      throw new Error(`Failed to refresh authentication token: ${error.message}`);
    }
  }
}

interface SavedSession {
  client_id?: string;
  access_token?: string;
  refresh_token?: string;
  expires_at?: number;
}

/**
 * Read the saved browser session, or null when it cannot be used. A file that is
 * unreadable, holds no access token, or expired without a refresh token would
 * otherwise shadow working credentials and strand the server unauthenticated.
 */
function readSavedSession(tokenPath: string): SavedSession | null {
  try {
    if (!fs.existsSync(tokenPath)) return null;
    const data = JSON.parse(fs.readFileSync(tokenPath, "utf-8")) as SavedSession;
    if (!data.access_token) return null;
    // A session with no stated expiry is treated like an expired one, matching
    // the refresh path: without a refresh token it cannot be renewed.
    const expired =
      typeof data.expires_at !== "number" || Date.now() >= data.expires_at - 60_000;
    if (expired && !data.refresh_token) return null;
    return data;
  } catch {
    return null;
  }
}

/**
 * Choose the credential source. Precedence:
 *
 * 1. SPROUT_API_TOKEN.
 * 2. A complete machine-to-machine triple (client ID, secret, org).
 * 3. A usable saved browser session.
 * 4. A client ID alone, for the interactive sign-in.
 * 5. Nothing, which leaves every API tool unusable.
 */
export function createAuthProvider(): AuthProvider | null {
  const apiToken = process.env.SPROUT_API_TOKEN;
  if (apiToken) {
    return new StaticTokenProvider(apiToken);
  }

  const clientId = process.env.SPROUT_CLIENT_ID;
  const clientSecret = process.env.SPROUT_CLIENT_SECRET;
  const orgId = process.env.SPROUT_ORG_ID;

  if (clientId && clientSecret && orgId) {
    return new OAuthM2MProvider(clientId, clientSecret, orgId);
  }

  const tokenPath = path.join(os.homedir(), ".sprout-mcp-auth.json");
  const session = readSavedSession(tokenPath);
  if (session) {
    // The session's own client ID wins. Environment client credentials ride
    // along only when they name the same client; otherwise a confidential
    // client would record one client and refresh against another.
    const sameClient = !session.client_id || !clientId || session.client_id === clientId;

    return new OAuthUserBasedProvider(
      sameClient ? clientId : undefined,
      sameClient ? clientSecret : undefined
    );
  }

  // Interactive user login. A client ID alone is enough: the browser flow uses
  // PKCE, so a public client needs no secret. A secret is still honored when
  // present (confidential client). A session file that exists but cannot be
  // used also lands here, so its specific message reaches the user.
  if (clientId || fs.existsSync(tokenPath)) {
    return new OAuthUserBasedProvider(clientId, clientSecret);
  }

  return null;
}

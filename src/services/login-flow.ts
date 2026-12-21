import http from "node:http";
import axios from "axios";
import { writeTokenFile } from "./auth.js";

/** Tokens the Sprout token endpoint returns for an authorization-code exchange. */
interface TokenResponse {
  access_token: string;
  refresh_token?: string;
  expires_in?: number;
}

export type LoginOutcome =
  | { status: "success"; refreshTokenSaved: boolean }
  | { status: "denied"; description: string }
  | { status: "state-mismatch" }
  | { status: "exchange-failed"; message: string };

export interface LoginFlowOptions {
  /** Port to bind. Pass 0 in tests to let the OS pick one. */
  port: number;
  state: string;
  redirectUri: string;
  clientId: string;
  /** Only a confidential client has one; PKCE alone proves the exchange. */
  clientSecret?: string;
  verifier: string;
  tokenEndpoint: string;
  tokenPath: string;
  /** Exchanges the authorization code for tokens. Injected in tests. */
  exchange?: (params: URLSearchParams) => Promise<TokenResponse>;
}

export interface LoginFlow {
  /** Binds the callback listener and resolves with the port actually in use. */
  start(): Promise<number>;
  /** Settles with the first callback outcome, after the browser response is flushed. */
  outcome: Promise<LoginOutcome>;
  close(): Promise<void>;
}

/** Build the authorize URL. URLSearchParams handles the encoding of every value. */
export function buildAuthorizeUrl(params: {
  authorizationEndpoint: string;
  clientId: string;
  redirectUri: string;
  state: string;
  challenge: string;
}): string {
  const query = new URLSearchParams({
    response_type: "code",
    client_id: params.clientId,
    redirect_uri: params.redirectUri,
    scope: "openid offline_access",
    state: params.state,
    code_challenge: params.challenge,
    code_challenge_method: "S256",
  });
  const separator = params.authorizationEndpoint.includes("?") ? "&" : "?";
  return `${params.authorizationEndpoint}${separator}${query.toString()}`;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function page(title: string, heading: string, body: string, accent: string): string {
  return `<!DOCTYPE html>
          <html>
          <head>
            <title>${escapeHtml(title)}</title>
            <style>
              body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; text-align: center; padding: 50px; background-color: #f7f9fa; }
              .card { background: white; padding: 40px; border-radius: 12px; box-shadow: 0 4px 12px rgba(0,0,0,0.05); display: inline-block; max-width: 500px; text-align: left; }
              h1 { color: ${accent}; margin-top: 0; text-align: center; }
              p { color: #555; font-size: 16px; line-height: 1.5; }
              code { font-size: 14px; word-break: break-all; }
            </style>
          </head>
          <body>
            <div class="card">
              <h1>${escapeHtml(heading)}</h1>
              ${body}
            </div>
          </body>
          </html>`;
}

const SUCCESS_PAGE = page(
  "Login Successful",
  "Login Successful",
  `<p>You have successfully authenticated with Sprout Social.</p>
              <p>You can close this browser tab and return to the terminal. The Sprout MCP server will now use your personal account.</p>`,
  "#2ecc71"
);

function failurePage(heading: string, detail: string): string {
  return page("Authentication Failed", heading, `<p>${escapeHtml(detail)}</p>`, "#e74c3c");
}

/**
 * Serve the OAuth redirect locally and settle exactly once on the first
 * callback. Every path — success, refusal, wrong state, failed exchange, and a
 * duplicate hit — responds to the browser and settles the outcome, so the CLI
 * always has something to exit on.
 */
export function createLoginFlow(options: LoginFlowOptions): LoginFlow {
  const exchange =
    options.exchange ??
    (async (params: URLSearchParams) => {
      const response = await axios.post<TokenResponse>(
        options.tokenEndpoint,
        params.toString(),
        { headers: { "Content-Type": "application/x-www-form-urlencoded" } }
      );
      return response.data;
    });

  let settled = false;
  let resolveOutcome!: (outcome: LoginOutcome) => void;
  const outcome = new Promise<LoginOutcome>((resolve) => {
    resolveOutcome = resolve;
  });

  const server = http.createServer((req, res) => {
    const parsed = new URL(req.url || "/", "http://localhost");

    if (parsed.pathname !== "/callback") {
      res.writeHead(404, { "Content-Type": "text/plain" });
      res.end("Not Found");
      return;
    }

    // A reload or a second tab must not re-run the exchange or touch the session.
    if (settled) {
      res.writeHead(400, { "Content-Type": "text/html; charset=utf-8" });
      res.end(failurePage("Login already finished", "Close this tab and return to the terminal."));
      return;
    }

    const finish = (statusCode: number, body: string, result: LoginOutcome) => {
      settled = true;
      res.writeHead(statusCode, { "Content-Type": "text/html; charset=utf-8" });
      // Settle after the response is flushed so a process exit cannot truncate it.
      res.end(body, () => resolveOutcome(result));
    };

    // A refused or cancelled consent comes back as ?error=..., with no code.
    const returnedError = parsed.searchParams.get("error");
    if (typeof returnedError === "string" && returnedError.length > 0) {
      const description =
        typeof parsed.searchParams.get("error_description") === "string"
          ? parsed.searchParams.get("error_description")!
          : returnedError;
      finish(
        400,
        failurePage("Authentication Failed", `Sprout returned: ${description}`),
        { status: "denied", description }
      );
      return;
    }

    const code = parsed.searchParams.get("code");
    if (typeof code !== "string" || code.length === 0) {
      finish(
        400,
        failurePage("Authentication Failed", "No authorization code received."),
        { status: "denied", description: "No authorization code received." }
      );
      return;
    }

    const receivedState = parsed.searchParams.get("state");
    if (typeof receivedState !== "string" || receivedState !== options.state) {
      finish(
        400,
        failurePage("Authentication Failed", "State mismatch. This request may have been tampered with."),
        { status: "state-mismatch" }
      );
      return;
    }

    const params = new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: options.redirectUri,
      client_id: options.clientId,
      code_verifier: options.verifier,
    });
    // PKCE proves the exchange on its own. A confidential client also has to
    // authenticate, but its secret is read from the environment at each use and
    // is never written to the session file.
    if (options.clientSecret) {
      params.set("client_secret", options.clientSecret);
    }

    void exchange(params)
      .then((tokens) => {
        if (!tokens.access_token) {
          throw new Error("the token endpoint returned no access_token");
        }
        const refreshToken = tokens.refresh_token;
        writeTokenFile(options.tokenPath, {
          client_id: options.clientId,
          access_token: tokens.access_token,
          ...(refreshToken ? { refresh_token: refreshToken } : {}),
          expires_at: Date.now() + (tokens.expires_in || 3600) * 1000,
        });
        finish(200, SUCCESS_PAGE, { status: "success", refreshTokenSaved: Boolean(refreshToken) });
      })
      .catch((error: any) => {
        const message = error.response?.data
          ? `${error.message}: ${JSON.stringify(error.response.data)}`
          : error.message;
        finish(
          500,
          failurePage("Authentication Failed", `Failed to exchange the authorization code: ${message}`),
          { status: "exchange-failed", message }
        );
      });
  });

  function start(): Promise<number> {
    return new Promise((resolve, reject) => {
      const onError = (error: NodeJS.ErrnoException) => {
        server.off("listening", onListening);
        reject(error);
      };
      const onListening = () => {
        server.off("error", onError);
        // Keep a later socket error from killing the CLI with a raw stack trace.
        server.on("error", (error) => console.error("Login callback server error:", error.message));
        const address = server.address();
        resolve(typeof address === "object" && address ? address.port : options.port);
      };
      server.once("error", onError);
      server.once("listening", onListening);
      server.listen(options.port);
    });
  }

  function close(): Promise<void> {
    return new Promise((resolve) => {
      if (!server.listening) {
        resolve();
        return;
      }
      server.close(() => resolve());
    });
  }

  return { start, outcome, close };
}

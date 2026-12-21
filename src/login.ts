#!/usr/bin/env node
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import readline from "node:readline";
import { stdin as input, stdout as output } from "node:process";
import open from "open";
import { OAUTH_AUTH_ENDPOINT, OAUTH_TOKEN_ENDPOINT } from "./constants.js";
import { resolveApiKey } from "./op-fallback.js";
import { createPkcePair } from "./services/pkce.js";
import { buildAuthorizeUrl, createLoginFlow, type LoginOutcome } from "./services/login-flow.js";

// The client ID is the only credential the browser flow needs. The secret is
// only read for a confidential client, and it is never written to disk.
resolveApiKey("SPROUT_CLIENT_ID", "op://Development/Sprout OAuth Client/client_id");
resolveApiKey("SPROUT_CLIENT_SECRET", "op://Development/Sprout OAuth Client/client_secret");

const DEFAULT_PORT = 3000;
const TOKEN_PATH = path.join(os.homedir(), ".sprout-mcp-auth.json");
/** How long to wait for the browser before giving up and releasing the port. */
const CALLBACK_TIMEOUT_MS = 10 * 60 * 1000;

async function promptForClientId(): Promise<string> {
  console.log("\n🔑 Sprout OAuth Client ID not found in the environment or 1Password.");
  console.log("Create one under Sprout Settings > Global Features > API > OAuth Client Management,");
  console.log("and register the redirect URI this command prints as an allowed redirect.");

  const rl = readline.createInterface({ input, output });
  try {
    // End of input closes the interface instead of answering. Treat that as no
    // client ID rather than letting the process fall out of the prompt.
    return await new Promise<string>((resolve) => {
      let answered = false;
      rl.once("close", () => {
        if (!answered) {
          answered = true;
          resolve("");
        }
      });
      rl.question("\nEnter Sprout OAuth Client ID: ", (answer) => {
        if (answered) return;
        answered = true;
        resolve(answer.trim());
      });
    });
  } finally {
    rl.close();
  }
}

function readPort(): number | null {
  const raw = process.env.SPROUT_OAUTH_PORT;
  if (!raw) return DEFAULT_PORT;

  const port = Number(raw);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    console.error(`\n❌ SPROUT_OAUTH_PORT must be a port number between 1 and 65535, got "${raw}".\n`);
    return null;
  }
  return port;
}

/** Resolves with the outcome, or null when the browser never came back. */
async function withTimeout(outcome: Promise<LoginOutcome>, ms: number): Promise<LoginOutcome | null> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), ms);
  });
  try {
    return await Promise.race([outcome, timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function reportOutcome(result: LoginOutcome | null, port: number): number {
  if (result === null) {
    console.error(
      `\n❌ No callback arrived within ${CALLBACK_TIMEOUT_MS / 60_000} minutes. Nothing was saved.`
    );
    console.error(`   If something else is holding port ${port}, free it or set SPROUT_OAUTH_PORT.`);
    return 1;
  }

  switch (result.status) {
    case "success":
      console.log("\n✅ Login successful. Session saved to:", TOKEN_PATH);
      if (!result.refreshTokenSaved) {
        console.log(
          "   Sprout did not return a refresh token, so this session lasts about an hour. Sign in again when it expires."
        );
      }
      return 0;

    case "denied":
      console.error(`\n❌ Sprout did not authorize the login: ${result.description}`);
      console.error("   Nothing was saved. Run the login again if that was not intentional.");
      return 1;

    case "exchange-failed":
      console.error(`\n❌ Failed to exchange the authorization code for tokens: ${result.message}`);
      console.error(
        "   Check that the redirect URI registered on your OAuth client matches the one printed above."
      );
      return 1;
  }
}

async function runLogin(): Promise<number> {
  let clientId = process.env.SPROUT_CLIENT_ID;
  if (!clientId) {
    try {
      clientId = await promptForClientId();
    } catch (error: any) {
      console.error("\n❌ Error reading input:", error.message);
      return 1;
    }
  }

  if (!clientId) {
    console.error("\n❌ A client ID is required to sign in.\n");
    return 1;
  }

  const port = readPort();
  if (port === null) return 1;

  const redirectUri = `http://localhost:${port}/callback`;
  // PKCE: prove we started the flow without shipping a secret.
  const { verifier, challenge } = createPkcePair();
  const state = crypto.randomBytes(16).toString("hex");

  const flow = createLoginFlow({
    port,
    state,
    redirectUri,
    clientId,
    clientSecret: process.env.SPROUT_CLIENT_SECRET,
    verifier,
    tokenEndpoint: OAUTH_TOKEN_ENDPOINT,
    tokenPath: TOKEN_PATH,
  });

  let boundPort: number;
  try {
    boundPort = await flow.start();
  } catch (error: any) {
    if (error.code === "EADDRINUSE") {
      console.error(`\n❌ Port ${port} is already in use, so Sprout cannot redirect back here.`);
      console.error("   Free that port, or set SPROUT_OAUTH_PORT to another one and register");
      console.error(`   http://localhost:<port>/callback as a redirect URI on your OAuth client.`);
    } else {
      console.error("\n❌ Could not start the local callback server:", error.message);
    }
    return 1;
  }

  if (boundPort !== port) {
    await flow.close();
    console.error(`\n❌ Asked for port ${port} but the callback server bound ${boundPort}. Nothing was saved.`);
    return 1;
  }

  const authUrl = buildAuthorizeUrl({
    authorizationEndpoint: OAUTH_AUTH_ENDPOINT,
    clientId,
    redirectUri,
    state,
    challenge,
  });

  console.log(`\nStarting local callback server on port ${boundPort}...`);
  console.log(`Redirect URI: ${redirectUri}`);
  console.log("This must be registered as an allowed redirect URI on your OAuth client.");
  console.log("\nOpening your browser to sign in to Sprout Social...");
  console.log("\nIf your browser doesn't open automatically, visit this URL:");
  console.log(authUrl);
  console.log(`\nWaiting for the callback (gives up after ${CALLBACK_TIMEOUT_MS / 60_000} minutes)...`);

  void open(authUrl).catch((error: Error) => {
    console.error("⚠️ Could not open a browser automatically. Use the URL above.", error.message);
  });

  const result = await withTimeout(flow.outcome, CALLBACK_TIMEOUT_MS);
  await flow.close();
  return reportOutcome(result, port);
}

runLogin()
  .catch((error) => {
    console.error("Fatal error during login:", error);
    return 1;
  })
  .then((code) => process.exit(code));

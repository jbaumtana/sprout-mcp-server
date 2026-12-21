import { execFileSync } from "node:child_process";

/**
 * Variables this module filled from 1Password rather than the caller setting
 * them. A credential the operator never exported must not outrank a saved
 * browser session, so createAuthProvider() checks this set before deciding.
 */
const fallbackFilled = new Set<string>();

/** True when the variable was filled by the 1Password fallback, not exported by the caller. */
export function isFallbackEnv(envVar: string): boolean {
  return fallbackFilled.has(envVar);
}

/** Test hook: forget which variables the fallback filled. */
export function resetFallbackTracking(): void {
  fallbackFilled.clear();
}

/**
 * If the given env var is empty, attempt to resolve it from 1Password CLI.
 * Sets process.env[envVar] on success so downstream code can read it normally.
 */
export function resolveApiKey(envVar: string, opRef: string): void {
  if (process.env[envVar]) return;
  try {
    const value = execFileSync("op", ["read", opRef], {
      encoding: "utf-8",
      timeout: 10000,
      stdio: ["pipe", "pipe", "pipe"],
    }).trim();
    if (value) {
      process.env[envVar] = value;
      fallbackFilled.add(envVar);
    }
  } catch {
    // 1Password CLI unavailable or item not found
  }
}

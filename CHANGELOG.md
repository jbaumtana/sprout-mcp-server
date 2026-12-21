# Changelog

This file records user-facing changes. Dates use the release date in the America/New_York time zone.

## Unreleased

- Fixed browser sign-in being unreachable on any machine that also had Sprout credentials in 1Password. Credentials the fallback injected into the environment shadowed the saved session; a saved session now ranks above them, while a variable you export yourself still wins.
- Added `sprout-mcp-login` to the package binaries, so signing in no longer requires a source checkout. `npm run login` still works in a clone.
- The server no longer exits when authentication fails at startup. A missing, expired, revoked, or rejected session logs the reason and registers the full tool catalog in discovery-only mode.
- Browser sign-in now reports a refused consent, saves nothing on any failure, and exits non-zero instead of leaving the callback server listening. It also gives up after ten minutes, and `SPROUT_OAUTH_PORT` moves the callback off port 3000 with a clear message when the port is taken.
- Sign-in no longer writes the OAuth client secret to the session file, and a session without a refresh token is reported as needing a new sign-in instead of a corrupt file.
- Added tests for the login callback server, the authorize URL, and credential precedence. The interactive flow previously had none.
- Updated `@hono/node-server` to 2.1.5 for [GHSA-rmxm-3fg6-px4f](https://github.com/advisories/GHSA-rmxm-3fg6-px4f).
- Added optional Sentry error reporting, off unless `SENTRY_DSN` is set. Reports carry only the error type, a fixed message, stack frames, the tool name, and a Sprout 5xx status. Post content, customer messages, tool arguments, and Sprout responses are never sent. See "Error reporting" in the README.

## 1.3.3, 2026-10-05

- Fixed the server version reported at runtime and in the user agent. It said 1.3.1 in the published 1.3.2 package. The source, MCPB manifest, and package now all report the same version.
- Updated transitive dependencies (`hono`, `fast-uri`, `ip-address`, `qs`) to patched versions that fix newly published security advisories. No tool or behavior changes.

## 1.3.2, 2026-08-12

- Updated transitive dependencies (`hono`, `ip-address`, `fast-uri`, `postcss`) to patched versions. No tool or behavior changes.
- The source, MCPB manifest, and reported server version now match the published package version.

## 1.3.1, 2026-06-05

- The server now starts without credentials and keeps the complete tool catalog available for discovery. API calls return setup guidance until authentication is configured.
- The package and server metadata now report the same version.

## 1.3.0, 2026-06-02

- Added browser-based OAuth login with PKCE. This path needs a client ID but does not store a client secret.
- Added seven workflow tools for reports, comparisons, pagination, trend analysis, campaign drafts, scheduling, and case triage.

## 1.2.0, 2026-06-01

- Added interactive user login and local session refresh.
- Added the MCPB manifest and bundle metadata.

# Sprout Social MCP server

A fork of [oliverames/sprout-mcp-server](https://github.com/oliverames/sprout-mcp-server) by Oliver Ames, released under the MIT License (see [LICENSE](LICENSE)). Unlike the original, it has no 1Password lookup or Sentry error reporting.

It reads analytics, inbox messages, listening data and support cases from Sprout Social, uploads media, and creates draft posts. It does not publish: every post is created as a draft for you to approve in Sprout. It does not reply to messages or change cases.

## Tools

| Area | Tools |
|---|---|
| Sign-in and account lookups | `sprout_auth_status`, `sprout_list_customers`, `sprout_list_profiles`, `sprout_list_tags`, `sprout_list_groups`, `sprout_list_users`, `sprout_list_teams`, `sprout_list_queues`, `sprout_list_topics` |
| Analytics | `sprout_get_profile_analytics`, `sprout_get_post_analytics`, `sprout_compile_performance_report`, `sprout_compare_profiles` |
| Inbox | `sprout_get_messages`, `sprout_get_all_messages` |
| Listening | `sprout_get_listening_messages`, `sprout_get_listening_metrics`, `sprout_analyze_listening_trends` |
| Support cases (read) | `sprout_get_cases`, `sprout_triage_support_cases` |
| Drafts and media | `sprout_create_draft_post`, `sprout_draft_campaign`, `sprout_schedule_campaign_queue`, `sprout_get_post`, `sprout_upload_media`, `sprout_start_multipart_upload`, `sprout_continue_multipart_upload`, `sprout_complete_multipart_upload` |

Media is uploaded from a URL that Sprout can reach, not from a file on your computer. Your Sprout plan and token permissions decide which of these calls succeed.

## Setup

**If this is your company's Sprout account, check with your security team first.** Post text, performance numbers, inbox messages, support cases and listening results, including customers' names and words, will be sent to Claude.

Run this from your own clone. Do not use `npx @oliverames/sprout-mcp-server`: that downloads the original server, not this fork.

1. Install [Node.js](https://nodejs.org) 22 or newer.
2. Clone and build:

   ```
   git clone <your fork's URL>
   cd sprout-mcp-server
   npm ci --ignore-scripts
   npm run build
   ```

3. Create a Sprout API token in Sprout's settings, under API token management. You may need an admin to enable API access.
4. In Claude Desktop, open Settings, then Developer, then Edit Config. Add this to `claude_desktop_config.json`, using the full path to your clone:

   ```json
   {
     "mcpServers": {
       "sprout": {
         "command": "node",
         "args": ["/full/path/to/sprout-mcp-server/dist/index.js"],
         "env": { "SPROUT_API_TOKEN": "paste-your-token-here" }
       }
     }
   }
   ```

   If the file already has `mcpServers`, add only the `sprout` entry. On Windows, write the path with forward slashes.
5. Quit Claude Desktop fully and reopen it. Ask: "List my Sprout profiles." A real list confirms the token works.

If the server reports multiple customers, add `"SPROUT_CUSTOMER_ID": "the-number"` next to the token. With that set, `sprout_auth_status` does not check the token against Sprout.

### Where the token goes

Only in that `env` block, in the config file on your computer. It is stored there as plain text, so do not sync or share the file.

### Where the token must never go

- A chat with Claude or any other assistant
- This repository or any other: code, `.env.example`, a project `.mcp.json`, commits, issues or pull requests
- Email, Slack, documents, screenshots or screen shares
- A command typed with the token in it, which stays in your shell history
- A cloud coding session or CI settings

If it lands in any of these, delete it in Sprout and make a new one.

## Other sign-in options

- OAuth machine-to-machine: set `SPROUT_CLIENT_ID`, `SPROUT_CLIENT_SECRET` and `SPROUT_ORG_ID` instead of the token.
- Browser sign-in: run `npm run login` and enter your OAuth client ID when asked, then put only `SPROUT_CLIENT_ID` in the config. Register `http://localhost:3000/callback` on your OAuth client first. The session is saved in `~/.sprout-mcp-auth.json`.

## Web version (custom connector)

`npm run start:http` serves the same tools over HTTP at `/mcp`, for use as a custom connector in Claude.

**Anyone who has the access key can read your Sprout inbox, listening data and support cases, upload media and create drafts.** Check with your security team before putting company data on a host.

1. Make an access key, at least 32 characters:

   ```
   node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
   ```

2. Deploy your fork to a Node.js host that provides HTTPS, with:
   - Build command: `npm ci --include=dev --ignore-scripts && npm run build`
   - Start command: `npm run start:http`
   - Secret settings: `SPROUT_API_TOKEN` and `MCP_ACCESS_KEY` (and `SPROUT_CUSTOMER_ID` if you have more than one customer)

   The server reads the port from `PORT` (default 3000) and speaks plain HTTP, so the host must add HTTPS. `/healthz` answers health checks. Enter the secrets only in the host's settings.
3. In Claude, open the connectors settings and add a custom connector with the URL `https://your-host/mcp`. Choose the API key sign-in, send it as `Authorization: Bearer`, and enter the access key. See [Claude's custom connector guide](https://support.claude.com/en/articles/11175166-getting-started-with-custom-connectors-using-remote-mcp). On Team and Enterprise plans an owner adds the connector, and a shared key gives every user your Sprout access.

To cut off access, change `MCP_ACCESS_KEY` on the host and restart.

## Development

```
npm ci --ignore-scripts
npm run build
npm test
```

The tests use stand-ins for Sprout. They do not show that the live API accepts these requests.

# Sprout Social analytics MCP server (read-only)

A trimmed fork of [oliverames/sprout-mcp-server](https://github.com/oliverames/sprout-mcp-server) by Oliver Ames, released under the MIT License (see [LICENSE](LICENSE)).

This fork only reads post and profile analytics from Sprout Social. It has no inbox, listening, support case, publishing or upload tools. Its API client refuses any Sprout API request outside the four listed below.

## Tools

| Tool | What it reads |
|---|---|
| `sprout_auth_status` | Whether sign-in is configured |
| `sprout_list_customers` | Customer IDs and names |
| `sprout_list_profiles` | Social profiles and their IDs |
| `sprout_get_profile_analytics` | Profile metrics by date |
| `sprout_get_post_analytics` | Published posts and their metrics |
| `sprout_compile_performance_report` | Profile metrics plus top posts |
| `sprout_compare_profiles` | Profile totals side by side |

Allowed API requests:

- `GET /v1/metadata/client`
- `GET /v1/{customer_id}/metadata/customer`
- `POST /v1/{customer_id}/analytics/profiles` (a query; Sprout uses POST for it)
- `POST /v1/{customer_id}/analytics/posts` (a query)

This limits what the server does, not what your token can do. Anyone holding the token can still call the rest of Sprout's API with whatever access the token has.

## Setup

**If this is your company's Sprout account, check with your security team first.** Post text and performance numbers will be sent to Claude.

Run this from your own clone. Do not use `npx @oliverames/sprout-mcp-server`: that downloads the original, untrimmed server, including its publishing and inbox tools.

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
       "sprout-analytics": {
         "command": "node",
         "args": ["/full/path/to/sprout-mcp-server/dist/index.js"],
         "env": { "SPROUT_API_TOKEN": "paste-your-token-here" }
       }
     }
   }
   ```

   If the file already has `mcpServers`, add only the `sprout-analytics` entry. On Windows, write the path with forward slashes.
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

## Development

```
npm ci --ignore-scripts
npm run build
npm test
```

The tests use stand-ins for Sprout. They do not show that the live API accepts these requests.

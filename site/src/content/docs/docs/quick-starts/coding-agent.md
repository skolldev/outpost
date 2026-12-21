---
title: Connect a coding agent
seoTitle: Connect Coding Agents to Outpost via MCP
description: Give a coding agent read access to Outpost's telemetry, over MCP or the Agent API.
sidebar:
  order: 10
---

Once Outpost has received telemetry, you can give a coding agent read-only access to **all projects**.

## Create an API Token

1. Open **Settings → API tokens** and choose **New token**.
2. Enter a name. Keep `telemetry:read`, which is already ticked, and leave the other scopes off.
3. Choose the **Owner**:
   - **Personal**: the token stops working when your account is deleted.
   - **Installation**: the token survives account deletion. Only admins can create one.
4. Choose **Create token**, and copy the token. It is shown only once.

Outpost also shows the MCP configuration for this token, with your Outpost URL filled in.

## Connect over MCP

Connect to `/mcp` on your Outpost server over streamable HTTP. A missing or invalid token returns `401`.

These clients have been checked against Outpost 0.5. Other MCP clients that support streamable HTTP
and a request header may work, but have not been checked.

### Claude Code

Add Outpost to `.mcp.json` at the root of your project. Claude Code reads the token from
`OUTPOST_TOKEN`, so the file holds no secret and can be committed:

```json title=".mcp.json"
{
  "mcpServers": {
    "outpost": {
      "type": "http",
      "url": "https://outpost.example.com/mcp",
      "headers": { "Authorization": "Bearer ${OUTPOST_TOKEN}" }
    }
  }
}
```

Then export the token where you start Claude Code:

```bash
export OUTPOST_TOKEN=<api-token>
```

The configuration Outpost shows after creating a token has the token itself in place of
`${OUTPOST_TOKEN}`. Keep that version out of the repository.

Checked with Claude Code 2.1.

### Codex

Add Outpost to `~/.codex/config.toml`:

```toml title="~/.codex/config.toml"
[mcp_servers.outpost]
url = "https://outpost.example.com/mcp"
bearer_token_env_var = "OUTPOST_TOKEN"
```

Then export the token where you start Codex:

```bash
export OUTPOST_TOKEN=<api-token>
```

Checked with Codex CLI 0.166.

### Other agents

Many agents can add an MCP server themselves. After you create the token, choose **Copy configuration**,
paste it into the agent, and ask it to add Outpost as an MCP server. The configuration holds the token,
so the agent sees it.

## Connect over the Agent API

The [Agent API](/docs/learn/access/#agent-api) offers the same tools over plain HTTP, for agents without
MCP. Outpost has an agent skill that tells the agent how to call it. Install the skill, then export
your Outpost URL and the token where the agent runs:

```bash
npx skills add skolldev/outpost --skill outpost-agent-api
export OUTPOST_URL=https://outpost.example.com
export OUTPOST_TOKEN=<api-token>
```

:::caution
The Agent API is not a stable API for scripts. See [Agent API requests](/docs/reference/agent-tools/#agent-api-requests).
:::

## Check it

Ask the agent which projects Outpost has. It calls `list_projects` and answers with their project slugs.

## Next

- [Agent Tools](/docs/reference/agent-tools/)
- [Check read permissions](/docs/reference/scopes/#telemetryread)
- [Debug a production incident](/docs/guides/using/debug-a-production-incident/)

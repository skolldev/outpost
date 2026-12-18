---
title: Scopes
description: What each API token scope allows, and who can grant it.
sidebar:
  order: 3
---

Scopes control what an [API token](/docs/learn/access/#api-tokens) can do. Choose the scopes when you create the token under
**Settings → API tokens**. They cannot be changed afterwards.

Send the token in the `Authorization` header:

```http
Authorization: Bearer <api-token>
```

| Scope             | Allows                                     | Who can grant it   |
| ----------------- | ------------------------------------------ | ------------------ |
| `telemetry:read`  | reading telemetry                          | admins and members |
| `issues:write`    | changing issue status from the Outpost TUI | admins and members |
| `artifacts:write` | uploading source maps                      | admins             |

No scope allows managing settings, projects or Outpost users. Sending telemetry takes a [Project Key](/docs/learn/access/#project-keys)
instead of an API token.

## `telemetry:read`

Lets a token read the telemetry of every project:

- through the [Tools](/docs/reference/agent-tools/) on the MCP server and the Agent API
- in the Outpost TUI

It changes nothing. The MCP server and the Agent API stay read-only whatever other scopes a token has.

## `issues:write`

Lets the Outpost TUI resolve and mute issues, and undo either. The token needs `telemetry:read` as well. Without
`issues:write` the Outpost TUI still shows issues and log records, but cannot change an issue's status.

It does not allow making a muted issue drop new events. That is only possible in the browser.

## `artifacts:write`

Lets `sentry-cli` create releases and
[upload Artifact Bundles](/docs/reference/sentry-compatibility/#sentry-cli-uploads). It does not allow
reading telemetry.

## Refused tokens

| Status | Meaning                                                   |
| ------ | --------------------------------------------------------- |
| `401`  | The token is missing, unknown, revoked or expired.        |
| `403`  | The token is valid but lacks the scope the request needs. |

The MCP server answers `401` in both cases.

## Next

- [Connect a coding agent](/docs/quick-starts/coding-agent/)
- [Use the Outpost TUI](/docs/quick-starts/outpost-tui/)
- [Upload source maps](/docs/guides/using/upload-source-maps/)

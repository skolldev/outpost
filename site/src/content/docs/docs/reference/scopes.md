---
title: Scopes
description: What each API Token Scope allows, and who can grant it.
sidebar:
  order: 3
---

A [Scope](/docs/learn/access/#scopes) is a permission an [API Token](/docs/learn/access/#api-tokens) carries. Choose the Scopes when you create the token under
**Settings → API tokens**. They cannot be changed afterwards.

Send the token in the `Authorization` header:

```http
Authorization: Bearer <api-token>
```

| Scope             | Allows                                     | Who can grant it   |
| ----------------- | ------------------------------------------ | ------------------ |
| `telemetry:read`  | reading telemetry                          | Admins and Members |
| `issues:write`    | changing Issue status from the Outpost TUI | Admins and Members |
| `artifacts:write` | uploading source maps                      | Admins             |

No Scope allows managing settings, Projects or Outpost Users. Sending telemetry takes a [Project Key](/docs/learn/access/#project-keys)
instead of an API Token.

## `telemetry:read`

Lets a token read the telemetry of every Project:

- through the [Tools](/docs/reference/agent-tools/) on the MCP Surface and the Agent API
- in the Outpost TUI

It changes nothing. The MCP Surface and the Agent API stay read-only whatever other Scopes a token has.

## `issues:write`

Lets the Outpost TUI resolve and mute Issues, and undo either. The token needs `telemetry:read` as well. Without
`issues:write` the Outpost TUI still shows Issues and Log Records, but cannot change an Issue's status.

It does not allow making a muted Issue drop new Events. That is only possible in the browser.

## `artifacts:write`

Lets `sentry-cli` create Releases and
[upload Artifact Bundles](/docs/reference/sentry-compatibility/#sentry-cli-uploads). It does not allow
reading telemetry.

## Refused tokens

| Status | Meaning                                                   |
| ------ | --------------------------------------------------------- |
| `401`  | The token is missing, unknown, revoked or expired.        |
| `403`  | The token is valid but lacks the Scope the request needs. |

The MCP Surface answers `401` in both cases.

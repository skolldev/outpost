---
title: Authentication and permissions
description: How browser sessions, project keys and API tokens control who can read, send or change data.
sidebar:
  order: 9
---

Outpost has three kinds of access, and each has its own credential:

| Who                                        | Uses                     | To                            |
| ------------------------------------------ | ------------------------ | ----------------------------- |
| a person in the browser                    | a session, after sign-in | use and manage Outpost        |
| an SDK or OpenTelemetry exporter           | a project key            | send telemetry to one project |
| `sentry-cli`, a terminal or a coding agent | an API token             | do what its scopes allow      |

The distinction matters when a credential is exposed. A project key lets someone submit data to
one project. A token with `telemetry:read` lets someone read data across the installation. Keep
API tokens out of client code.

See [credential lifetimes](/docs/reference/limits/#access) for expiration times.

## Outpost Users

Everyone who signs in can see every project. Roles determine what they can change.

### Roles

Each Outpost user is an admin or a member:

- An **Admin** manages the installation: projects and their project keys, uptime monitors, notification
  channels, the data retention policy, Outpost users and every API token. All of these are under
  **Settings**.
- A **Member** can see all telemetry, change issue status, and create API tokens for their own use.
  **Settings → API tokens** is the only part of **Settings** a member can open.

A role cannot be changed after the account is created.

The first admin is created from [`OUTPOST_ADMIN_EMAIL`](/docs/reference/configuration/#outpost_admin_email)
and [`OUTPOST_ADMIN_PASSWORD`](/docs/reference/configuration/#outpost_admin_password) when the
installation starts with no accounts. Outpost refuses to delete the last admin.

### Invitations

Admins can [invite people](/docs/guides/running/invite-users-and-reset-passwords/) under **Settings → Users**.
Choose a role and share the single-use link privately. Whoever opens it chooses their email address
and password.

### Sessions

A browser session lasts up to [14 days](/docs/reference/limits/#access). Deleting an account or
resetting its password leaves existing sessions active. When someone leaves, also
[revoke any installation tokens they knew](/docs/guides/running/invite-users-and-reset-passwords/#remove-someone).

### Password Resets

Outpost does not send email. When someone forgets their password, an admin creates a password reset for
their account and passes the link on. It works once, and leaves existing sessions signed in.

## Project Keys

A project key lets an SDK or exporter send telemetry to one project. It cannot read anything, so it is
safe to ship inside a browser bundle or a mobile app.

A project gets its first project key when it is created. Under **Settings → Projects**, an admin can add
more, revoke one, or enable a revoked one again. To rotate a key, add a new one, deploy it, then revoke
the old one.

### DSNs

A DSN is the address a Sentry SDK is configured with. It holds Outpost's address, the project key and
the project's id:

```text
https://<project-key>@outpost.example.com/<project-id>
```

The address comes from [`OUTPOST_PUBLIC_URL`](/docs/reference/configuration/#outpost_public_url), so set
that before you copy any DSN. An OpenTelemetry exporter uses the same project key, in a header instead.
**Settings → Projects** shows both, filled in.

## API Tokens

An API token is a secret that lets a tool act on Outpost without a session. It is shown once, when it is
created under **Settings → API tokens**. A member sees and revokes only their own tokens. An admin sees
and revokes all of them.

You choose the expiration date when you create the token. To extend access, create a replacement
and update the tool that uses it. Expired tokens stay on the list until you revoke them.

### Personal Tokens

A personal token belongs to the Outpost user who created it. It stops working the moment that account
is deleted. Admins and members can create one.

### Installation Tokens

An installation token belongs to the installation, so it outlives whoever created it. Use one for CI.
Only an admin can create one.

## Scopes

A scope is a permission an API token carries. The scopes are chosen when the token is created, and
cannot be changed. There are three:

- [`telemetry:read`](/docs/reference/scopes/#telemetryread), for coding agents and the Outpost TUI
- [`issues:write`](/docs/reference/scopes/#issueswrite), for changing issue status from the Outpost TUI
- [`artifacts:write`](/docs/reference/scopes/#artifactswrite), for uploading source maps with
  `sentry-cli`

## Coding agents

### Tools

An agent can [look up an issue](/docs/reference/agent-tools/#get_issue) and read its stack trace,
related logs and trace. All [agent tools](/docs/reference/agent-tools/) are read-only.

<a id="mcp-surface"></a>

### MCP server

Outpost includes an MCP server at `/mcp`. [Connect a coding agent](/docs/quick-starts/coding-agent/)
with a read-only token.

### Agent API

The Agent API offers the same tools over plain HTTP, for agents that cannot use MCP. It is made for
agents, not scripts, and may change in any Outpost version.

## Outpost TUI

[Run the Outpost TUI](/docs/quick-starts/outpost-tui/) alongside your editor to watch unresolved
issues and follow live logs. On first launch, the TUI opens a browser so you can create a personal
token. Include `issues:write` if you want to resolve or mute issues from the terminal.

## Next

- [Notification delivery](/docs/learn/notification-delivery/)
- [Invite users and reset passwords](/docs/guides/running/invite-users-and-reset-passwords/)
- [Connect a coding agent](/docs/quick-starts/coding-agent/)
- [Use the Outpost TUI](/docs/quick-starts/outpost-tui/)

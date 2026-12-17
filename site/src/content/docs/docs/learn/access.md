---
title: "Access: Project Keys, DSNs, API Tokens, Scopes and roles"
description: Who can sign in to Outpost and what each role can do, and the credentials that send telemetry and let tools read it.
sidebar:
  label: Access
  order: 5
---

Outpost has three kinds of access, and each has its own credential:

| Who                                        | Uses                     | To                            |
| ------------------------------------------ | ------------------------ | ----------------------------- |
| a person in the browser                    | a Session, after sign-in | use and manage Outpost        |
| an SDK or OpenTelemetry exporter           | a Project Key            | send telemetry to one Project |
| `sentry-cli`, a terminal or a coding agent | an API Token             | do what its Scopes allow      |

No credential works where another is expected. An API Token cannot sign in to the browser, and a
Project Key cannot read anything.

[Limits](/docs/reference/limits/#access) gives how long each credential lasts.

## Outpost Users

An Outpost User is a person who can sign in to Outpost. Everyone who can sign in sees every Project.

### Roles

Each Outpost User is an Admin or a Member:

- An **Admin** manages the Installation: Projects and their Project Keys, Uptime Monitors, Notification
  Channels, the Data Retention Policy, Outpost Users and every API Token. All of these are under
  **Settings**.
- A **Member** can see all telemetry, change Issue status, and create API Tokens for their own use.
  **Settings → API tokens** is the only part of **Settings** a Member can open.

A role cannot be changed after the account is created.

The first Admin is created from [`OUTPOST_ADMIN_EMAIL`](/docs/reference/configuration/#outpost_admin_email)
and [`OUTPOST_ADMIN_PASSWORD`](/docs/reference/configuration/#outpost_admin_password) when the
Installation starts with no accounts. Outpost refuses to delete the last Admin.

### Invitations

An Admin adds people with an Invitation, under **Settings → Outpost users**. The Admin chooses only
the role, and Outpost shows a link once. Whoever opens the link picks their own email address and
password. The link works once, and expires.

An Admin never sets or learns anyone's password.

### Sessions

Signing in starts a Session, which expires on its own. A Session is not ended by deleting the account
or changing its password. Someone who has left can keep using Outpost until their Session expires, so
also revoke their API Tokens. Deleting an account does that for their Personal Tokens.

### Password Resets

Outpost does not send email. When someone forgets their password, an Admin creates a Password Reset for
their account and passes the link on. It works once, and leaves existing Sessions signed in.

## Project Keys

A Project Key lets an SDK or exporter send telemetry to one Project. It cannot read anything, so it is
safe to ship inside a browser bundle or a mobile app.

A Project gets its first Project Key when it is created. Under **Settings → Projects**, an Admin can add
more, revoke one, or enable a revoked one again. To rotate a key, add a new one, deploy it, then revoke
the old one.

### DSNs

A DSN is the address a Sentry SDK is configured with. It holds Outpost's address, the Project Key and
the Project's id:

```text
https://<project-key>@outpost.example.com/<project-id>
```

The address comes from [`OUTPOST_PUBLIC_URL`](/docs/reference/configuration/#outpost_public_url), so set
that before you copy any DSN. An OpenTelemetry exporter uses the same Project Key, in a header instead.
**Settings → Projects** shows both, filled in.

## API Tokens

An API Token is a secret that lets a tool act on Outpost without a Session. It is shown once, when it is
created under **Settings → API tokens**. A Member sees and revokes only their own tokens. An Admin sees
and revokes all of them.

A token may have an expiry. It is fixed when the token is created and cannot be extended, so to keep
going you create a new token and swap it in. An expired token stays listed until someone revokes it.

### Personal Tokens

A Personal Token belongs to the Outpost User who created it. It stops working the moment that account
is deleted. Admins and Members can create one.

### Installation Tokens

An Installation Token belongs to the Installation, so it outlives whoever created it. Use one for CI.
Only an Admin can create one.

## Scopes

A Scope is a permission an API Token carries. The Scopes are chosen when the token is created, and
cannot be changed. There are three:

- [`telemetry:read`](/docs/reference/scopes/#telemetryread), for coding agents and the Outpost TUI
- [`issues:write`](/docs/reference/scopes/#issueswrite), for changing Issue status from the Outpost TUI
- [`artifacts:write`](/docs/reference/scopes/#artifactswrite), for uploading source maps with
  `sentry-cli`

## Coding agents

### Tools

A Tool is one operation a coding agent can call, such as one that returns an Issue with its stack,
Trace and surrounding Log Records. A Tool reports the telemetry Outpost received, and the agent draws the
conclusions. Tools only read. [Agent Tools](/docs/reference/agent-tools/) lists them.

### MCP Surface

The MCP Surface offers the Tools to agents that support MCP. It is part of Outpost, at `/mcp`, not a
separate server.

### Agent API

The Agent API offers the same Tools over plain HTTP, for agents that cannot use MCP. It is made for
agents, not scripts, and may change in any Outpost Version.

## Outpost TUI

The Outpost TUI is a terminal view you keep open beside other work. It shows new Issues and follows Log
Records as they arrive, and resolves or mutes an Issue with one key. Everything else is done in the
browser.

It signs in with an API Token, and on its first start opens the page that creates a Personal Token for
it. Without `issues:write` it shows everything but cannot change Issue status.

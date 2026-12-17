---
title: Installation, Projects, Environments and Releases
description: How Outpost organizes telemetry, from the Installation down to the Release that produced it.
sidebar:
  label: Projects, Environments and Releases
  order: 2
---

Telemetry is organized in three levels: the Installation holds Projects, and each Project has
Environments and Releases.

## Installation

An Installation is one deployed Outpost and its data. It owns every Project, account, credential and
setting. There is no organization or team inside it, so everyone who can sign in can see every Project.

People sign in as Outpost Users. An **Admin** manages the Installation, and a **Member** uses it.
[Access](/docs/learn/access/#outpost-users) covers what each can do.

Paths that `sentry-cli` uses name an organization. Outpost ignores that part.

## Outpost Version

An Outpost Version is the version of Outpost that an Installation runs, such as `0.5.0`. You upgrade an
Installation to a newer Outpost Version. Any version upgrades directly to the latest, and only the latest
receives fixes. It has nothing to do with the [Releases](#releases) of your own code.

## Projects

A Project is one application component that sends telemetry, such as a web frontend or an API. A
product made of a frontend and a backend is two Projects. Telemetry always belongs to exactly one
Project.

An Admin creates Projects under **Settings → Projects**. A Project has two names:

- The **Project Name** is the label Outpost shows. It is unique in the Installation, whatever its case,
  and an Admin can change it.
- The **Project Slug**, such as `shop-frontend`, is how `sentry-cli` and coding agents name the Project.
  It is chosen when the Project is created and never changes.

## Environments

An Environment is where telemetry came from within a Project, such as `production` or `staging`. The
SDK or exporter names it with each item it sends. Outpost creates an Environment the first time
telemetry names it, so there is nothing to register. Telemetry that names none goes to `production`.

### Environment Names

Two Projects that each have a `production` Environment share the Environment Name `production`. The
Environment filter at the top of the page selects Environment Names, so choosing `production` shows the
`production` Environment of every Project at once.

## Releases

A Release is one version of one Project's code, such as `shop@1.4.0`. The SDK names it with the
telemetry it sends, and `sentry-cli` can create one before anything is sent. Outpost creates a Release
the first time either names it. Two Projects with the same version string have two separate Releases.

A Release lets you filter telemetry by the code that produced it, and holds the source maps that turn
minified stack traces back into your source.
[Issues](/docs/learn/issues/#symbolication) explains how they are used.

**Releases** lists each Project's Releases, with when each was first seen, its source maps and how many
error groups it has. It does not record when a Release was deployed.

## Uptime Monitors

An Uptime Monitor is the one kind of telemetry that Outpost collects itself. It belongs to one Project
and one Environment, and fetches one URL on a schedule. An Admin creates it under
**Settings → Uptime monitors**.

- Each probe is an **Uptime Check**: whether it succeeded, how long the response took to start, and any
  HTTP status. A failed probe is tried once more before the Uptime Check is recorded as failed.
- A failed Uptime Check has a **Failure Kind**: DNS resolution, connection refused, TLS, timeout, an
  HTTP error status, or other.
- Three failed Uptime Checks in a row open an **Incident**. The next successful Uptime Check closes it.

[Limits](/docs/reference/limits/#uptime) has the intervals and timeouts.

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

Paths that `sentry-cli` uses name an organization. Outpost does not use that part.

## Outpost Version

An Outpost Version is the version of Outpost that an Installation runs, such as `0.5.0`. You upgrade an
Installation to a newer Outpost Version. Any version upgrades directly to the latest, and only the latest
receives fixes. It has nothing to do with the [Releases](#releases) of your own code.

## Projects

A Project is one application component that sends telemetry, such as a web frontend or an API. A
product made of a frontend and a backend is two Projects. Telemetry always belongs to exactly one
Project.

Projects are created under **Settings → Projects**. A Project has two names.

### Project Name

The Project Name is the label Outpost shows. It is unique in the Installation, whatever its case, and it
can be changed.

### Project Slug

The Project Slug, such as `shop-frontend`, is how `sentry-cli` and coding agents name the Project. It is
chosen when the Project is created and never changes.

## Environments

An Environment is where telemetry came from within a Project, such as `production` or `staging`. The
SDK or exporter names it with each item it sends. Outpost creates an Environment the first time
telemetry names it, so there is nothing to register.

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

**Releases** lists each Project's Releases, with when each was first seen and its source maps. It does
not record when a Release was deployed.

## Uptime Monitors

An Uptime Monitor fetches one URL on a schedule, to see whether it is up and how fast it answers. It
is not telemetry: Outpost does the fetching itself. It belongs to one Project and one Environment, and
is created under **Settings → Uptime monitors**.

[Limits](/docs/reference/limits/#uptime) has the intervals and timeouts.

### Uptime Checks

Each fetch is an Uptime Check. It records whether it succeeded, how long the response took to start,
and any HTTP status. A failed fetch is tried once more before the Uptime Check is recorded as failed.

A failed Uptime Check has a **Failure Kind**: DNS resolution, connection refused, TLS, timeout, an HTTP
error status, or other.

### Incidents

Three failed Uptime Checks in a row open an Incident. The next successful Uptime Check closes it.

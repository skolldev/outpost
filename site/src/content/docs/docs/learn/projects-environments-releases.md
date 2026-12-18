---
title: Installation, Projects, Environments and Releases
description: How Outpost organizes telemetry, from the installation down to the release that produced it.
sidebar:
  label: Projects, Environments and Releases
  order: 2
---

Imagine a shop with a web frontend and an API. Both send data to the same Outpost installation.
Each has its own project, environments and releases.

## Installation

An installation includes your Outpost server, its database and all your settings.
Everyone who signs in can see every project. Use separate installations if teams need separate access.

Outpost ignores the organization name in `sentry-cli` requests.

## Outpost Version

You can [upgrade Outpost](/docs/guides/running/upgrade/) directly from any version to the latest.
Only the latest version receives fixes. Your application’s [releases](#releases) have their own version numbers.

## Projects

Create a project for each component that sends telemetry. For the shop, create `shop-frontend`
and `shop-api`. Each error, log record or span belongs to exactly one project.

Projects are created under **Settings → Projects**. A project has two names.

### Project Name

You can change the display name at any time. Names must be unique, so `Shop` and `shop` count as the same name.

### Project Slug

The project slug, such as `shop-frontend`, is how `sentry-cli` and coding agents name the project. It is
chosen when the project is created and never changes.

## Environments

An environment is where telemetry came from within a project, such as `production` or `staging`. The
SDK or exporter names it with each item it sends. Outpost creates an environment the first time
telemetry names it, so there is nothing to register.

### Environment Names

If your frontend and backend both report to `production`, choosing `production` in the environment filter
shows data from both projects.

## Releases

A release is one version of one project's code, such as `shop@1.4.0`. The SDK names it with the
telemetry it sends, and `sentry-cli` can create one before anything is sent. Outpost creates a release
the first time either names it. Two projects with the same version string have two separate releases.

A release lets you filter telemetry by the code that produced it, and holds the source maps that turn
minified stack traces back into your source.
[Issues](/docs/learn/issues/#symbolication) explains how they are used.

**Releases** lists each project's releases, with when each was first seen and its source maps. It does
not record when a release was deployed.

## Uptime Monitors

An uptime monitor fetches one URL on a schedule, to see whether it is up and how fast it answers. It
is not telemetry: Outpost does the fetching itself. It belongs to one project and one environment, and
is created under **Settings → Uptime monitors**.

[Set up an uptime monitor](/docs/guides/using/monitor-uptime/) or check the [available intervals and timeouts](/docs/reference/limits/#uptime).

### Uptime Checks

Each fetch is an uptime check. It records whether it succeeded, how long the response took to start,
and any HTTP status. A failed fetch is tried once more before the uptime check is recorded as failed.

A failed uptime check has a **Failure Kind**: DNS resolution, connection refused, TLS, timeout, an HTTP
error status, or other.

### Incidents

Three failed uptime checks in a row open an incident. The next successful uptime check closes it.

## Next

- [How Outpost groups errors](/docs/learn/issues/)
- [Investigate a regression](/docs/guides/using/investigate-a-regression/)
- [Monitor uptime](/docs/guides/using/monitor-uptime/)

---
title: Projects and environments
description: How projects separate applications, environments identify where they run and releases identify their builds.
sidebar:
  order: 2
---

A shop has a storefront and a payments API. Each runs in staging and production. Two projects
keep their errors separate. A shared environment name lets you see production traffic from both.

## Installation

An installation includes your Outpost server, its database and all your settings.
Everyone who signs in can see every project. Use separate installations if teams need separate access.

Outpost ignores the organization name in `sentry-cli` requests.

## Outpost Version

You can [upgrade Outpost](/docs/guides/running/upgrade/) directly from any version to the latest.
Only the latest version receives fixes. Your application’s [releases](#releases) have their own version numbers.

## Projects

The storefront reports to `shop-frontend` and the API to `shop-api`. Each error, log record or
span belongs to one project. A single checkout can involve both projects.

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
shows data from both projects. If the API uses `prod` instead, the same filter leaves its data out.
Environments label telemetry. They don’t restrict who can see it.

## Releases

A project can run several versions in the same environment during a rollout. The release identifies
the build that produced each event. Two projects that both report `1.4.0` have separate
[releases and source maps](/docs/learn/releases-and-symbolication/).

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

- [Error grouping and fingerprints](/docs/learn/issues/)
- [Investigate a regression](/docs/guides/using/investigate-a-regression/)
- [Monitor uptime](/docs/guides/using/monitor-uptime/)

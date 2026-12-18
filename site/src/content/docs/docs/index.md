---
title: Outpost documentation
description: Run Outpost, send it telemetry from your projects, and look up settings.
tableOfContents: false
---

Outpost is self-hosted error tracking and observability. It receives telemetry from Sentry SDKs
and OpenTelemetry exporters, and runs as one container next to one PostgreSQL database.

## Start here

1. **[Run Outpost](/docs/quick-starts/run-outpost/)** on your machine with Docker Compose.
2. Send it telemetry from a [Sentry SDK](/docs/quick-starts/sentry-sdk/) or an
   [OpenTelemetry exporter](/docs/quick-starts/opentelemetry/).
3. Explore your data in the browser, [from a terminal](/docs/quick-starts/outpost-tui/) or
   [with a coding agent](/docs/quick-starts/coding-agent/).

## Investigate a problem

- [Investigate an error](/docs/guides/using/investigate-an-error/) from the stack trace to the fix.
- [Find a slow request](/docs/guides/using/find-a-slow-request/) by comparing two traces.
- [Troubleshoot missing telemetry](/docs/guides/using/troubleshoot-missing-telemetry/) if nothing shows up.

## Run it for your team

- Deploy [with Docker Compose](/docs/guides/running/deploy-docker-compose/) or
  [on Kubernetes](/docs/guides/running/deploy-kubernetes/).
- [Upgrade](/docs/guides/running/upgrade/) Outpost.
- [Back up and restore](/docs/guides/running/back-up-and-restore/) the database.
- [Set up notifications](/docs/guides/using/set-up-notifications/) for new issues and downtime.

## Switch from Sentry

- [What Outpost is, and what it leaves out](/docs/learn/what-outpost-is/) helps you decide.
- [Move from Sentry](/docs/guides/using/move-from-sentry/) has the steps.

## Look something up

- [Configuration](/docs/reference/configuration/): every environment variable and its default.
- [Sentry compatibility](/docs/reference/sentry-compatibility/) and
  [OpenTelemetry support](/docs/reference/opentelemetry/): what Outpost accepts.
- [Agent Tools](/docs/reference/agent-tools/): what a coding agent can read.
- [Limits](/docs/reference/limits/): sizes, times and history.

## Learn the concepts

The Learn pages build on each other. Start with [What Outpost is](/docs/learn/what-outpost-is/), then
[Projects, Environments and Releases](/docs/learn/projects-environments-releases/) and
[Issues](/docs/learn/issues/).

These docs cover the latest version of Outpost. Version labels show when newer features became available.

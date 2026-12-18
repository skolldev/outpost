---
title: What Outpost is, and what it leaves out
description: Outpost receives telemetry from Sentry SDKs and OpenTelemetry exporters, runs as one container beside PostgreSQL, and leaves out much of Sentry.
sidebar:
  label: What Outpost is
  order: 1
---

Outpost is error tracking and observability that you host yourself. It is built for individuals and
small teams who want Sentry's SDKs without running Sentry.

If you already use Sentry, you can [switch your apps to Outpost](/docs/guides/using/move-from-sentry/)
by changing their DSNs. Your existing history stays in Sentry.

## Telemetry

Telemetry includes the errors, traces and logs your code sends to Outpost. If your SDK samples
one in ten requests, Outpost counts only the requests it receives.

## Sentry Compatibility

Outpost accepts telemetry from Sentry SDKs, and source maps from `sentry-cli`. You keep the Sentry SDK
you already use and point it at Outpost instead.

Outpost doesn’t support
session replay, profiling, cron monitoring, release health, code owners or issue tracker integrations,
and it does not implement Sentry's web API. [Sentry compatibility](/docs/reference/sentry-compatibility/)
lists what is accepted.

## OpenTelemetry exporters

You can send logs and traces over OTLP/HTTP from an OpenTelemetry SDK or Collector.
For error tracking, use a Sentry SDK.

[OpenTelemetry support](/docs/reference/opentelemetry/) lists what Outpost accepts this way, and what it does
not.

## How Outpost runs

Outpost is one container next to one PostgreSQL database. It needs no Kafka, Redis, ClickHouse or object
store. That keeps it simple to run, and sets its limits:

- **One instance.** Outpost has no replicas and no high availability. An upgrade stops it before the
  new version starts, and telemetry sent in between is lost unless the SDK retries.
- **Best-effort delivery.** Outpost answers an SDK before it saves what it received, so a crash can lose
  telemetry that was still queued. When it falls behind, it tells SDKs to back off.
- **One tenant.** Everyone who can sign in sees everything. Teams that need to be kept apart run
  separate deployments.

Check the [ingest limits](/docs/reference/limits/#ingest) before sizing your deployment.

## Where you read it

You read telemetry in the browser, in a terminal, or through a coding agent.
[Access](/docs/learn/access/) explains how each of them signs in.

## Next

- [Projects, environments and releases](/docs/learn/projects-environments-releases/)
- [Run Outpost](/docs/quick-starts/run-outpost/)
- [Move from Sentry](/docs/guides/using/move-from-sentry/)

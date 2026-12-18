---
title: What Outpost is, and what it leaves out
description: What you can monitor with Outpost, which data it accepts and what to check before moving from Sentry.
sidebar:
  label: What Outpost is
  hidden: true
---

Outpost is a self-hosted application for investigating errors, logs and slow requests.
It also checks URLs for downtime. You run one container and one PostgreSQL database.

If you already use Sentry, you can [switch your apps to Outpost](/docs/guides/using/move-from-sentry/)
by changing their DSNs. Your existing history stays in Sentry.

## Telemetry

Telemetry includes the errors, traces and logs your code sends to Outpost. If your SDK samples
one in ten requests, Outpost counts only the requests it receives.

## Sentry Compatibility

Outpost accepts telemetry from Sentry SDKs, and source maps from `sentry-cli`. You keep the Sentry SDK
you already use and point it at Outpost instead.

Outpost leaves out session replay, profiling, cron monitoring, release health, code owners and
issue tracker integrations. It does not implement Sentry’s web API.
[Sentry compatibility](/docs/reference/sentry-compatibility/) lists what is accepted.

## OpenTelemetry exporters

You can send logs and traces over OTLP/HTTP from an OpenTelemetry SDK or Collector.
For error tracking, use a Sentry SDK.

[OpenTelemetry support](/docs/reference/opentelemetry/) lists what Outpost accepts this way, and what it does
not.

## How Outpost runs

Outpost runs as a single instance. Everyone who signs in can see every project.
An upgrade briefly interrupts ingestion, and accepted data can be lost if the process stops before
it saves that data. [Architecture and deployment](/docs/learn/architecture/) explains those trade-offs.

## Where you read it

You read telemetry in the browser, in a terminal, or through a coding agent.
[Authentication and permissions](/docs/learn/access/) explains how each of them signs in.

## Next

- [Run Outpost](/docs/quick-starts/run-outpost/)
- [Connect your app](/docs/quick-starts/connect-your-app/)
- [Move from Sentry](/docs/guides/using/move-from-sentry/)

---
title: What Outpost is, and what it leaves out
seoTitle: Outpost Features and Limits – Self-Hosted Error Tracking
description: What you can monitor with Outpost, which data it accepts and what to check before moving from Sentry.
sidebar:
  label: What Outpost is
  hidden: true
---

Outpost is an open-source, self-hosted error tracking and observability platform for individuals and
small teams. You use it to investigate errors, logs and slow requests, and to check URLs for downtime.
You run one container and one PostgreSQL database.

If you already use Sentry, you can [switch your apps to Outpost](/docs/guides/using/move-from-sentry/)
by changing their DSNs. Your existing history stays in Sentry.

## Capabilities

| Capability                                                              | In Outpost                                                               |
| ----------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| Self-hosted                                                             | Yes                                                                      |
| License                                                                 | AGPL-3.0, open source                                                    |
| Application containers                                                  | One                                                                      |
| Database                                                                | PostgreSQL                                                               |
| Kafka, Redis or ClickHouse                                              | Not needed                                                               |
| Object storage                                                          | Not needed                                                               |
| Errors, logs and traces from Sentry SDKs                                | Yes, with [documented limits](/docs/reference/sentry-compatibility/)     |
| [Source maps from `sentry-cli`](/docs/guides/using/upload-source-maps/) | Yes                                                                      |
| [OpenTelemetry logs and traces](/docs/reference/opentelemetry/)         | Yes, over OTLP/HTTP                                                      |
| OpenTelemetry metrics                                                   | No                                                                       |
| Issues from OpenTelemetry exceptions                                    | No                                                                       |
| [Uptime monitoring](/docs/features/uptime/)                             | Yes                                                                      |
| Notifications                                                           | [Microsoft Teams and webhooks](/docs/guides/using/set-up-notifications/) |
| [MCP server for coding agents](/docs/reference/agent-tools/)            | Yes, read-only                                                           |
| [Terminal interface](/docs/quick-starts/outpost-tui/)                   | Yes                                                                      |
| Session replay                                                          | No                                                                       |
| Profiling                                                               | No                                                                       |
| Cron monitoring                                                         | No                                                                       |
| [Import of existing Sentry data](/docs/guides/using/move-from-sentry/)  | No                                                                       |
| [Horizontal scaling](/docs/learn/architecture/)                         | No                                                                       |
| [High availability](/docs/learn/architecture/)                          | No                                                                       |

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

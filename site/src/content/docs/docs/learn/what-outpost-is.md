---
title: What Outpost is, and what it leaves out
description: Outpost receives telemetry from Sentry SDKs and OpenTelemetry exporters, runs as one container beside PostgreSQL, and leaves out much of Sentry.
sidebar:
  label: What Outpost is
  order: 1
---

Outpost is error tracking and observability that you host yourself. It is built for individuals and
small teams who want Sentry's SDKs without running Sentry.

The Learn pages build on each other, so read them in order. They assume you know roughly what Sentry
does, and cover what is particular to Outpost.

## Telemetry

Telemetry is the operational data your code sends to Outpost: errors, traces and logs. Outpost stores
what it receives and reports it as it arrived. It does not guess what is missing, such as requests that
an SDK left out of a sample.

Outpost does not collect telemetry itself, except for probing URLs you give it. Your code sends it, in
one of two ways.

## Sentry Compatibility

Outpost accepts telemetry from Sentry SDKs, and source maps from `sentry-cli`. You keep the Sentry SDK
you already use and point it at Outpost instead.

Sentry Compatibility covers the protocol those two tools speak, not the rest of Sentry. Outpost has no
session replay, profiling, cron monitoring, release health, code owners or issue tracker integrations,
and it does not implement Sentry's web API. [Sentry compatibility](/docs/reference/sentry-compatibility/)
lists what is accepted.

## OpenTelemetry exporters

An OpenTelemetry exporter sends logs and traces to Outpost over OTLP/HTTP, instead of a Sentry SDK. It may
be an SDK's exporter or an OpenTelemetry Collector.

Errors are grouped only from Sentry SDKs. An exception recorded on an OpenTelemetry span does not appear
among them. Metrics are not accepted. [OpenTelemetry](/docs/reference/opentelemetry/) lists the
endpoints.

## How Outpost runs

Outpost is one container next to one PostgreSQL database. It needs no Kafka, Redis, ClickHouse or object
store. That keeps it simple to run, and sets its limits:

- **One instance.** Outpost has no replicas and no high availability. An upgrade stops it before the
  new version starts, and telemetry sent in between is lost unless the SDK retries.
- **Best-effort delivery.** Outpost answers an SDK before it saves what it received, so a crash can lose
  telemetry that was still queued. When it falls behind, it tells SDKs to back off.
- **One tenant.** Everyone who can sign in sees everything. Teams that need to be kept apart run
  separate deployments.

[Limits](/docs/reference/limits/) has the numbers.

## Where you read it

You read telemetry in the browser, in a terminal with the Outpost TUI, or through a coding agent.
[Access](/docs/learn/access/) explains how each of them signs in.

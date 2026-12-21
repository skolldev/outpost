---
layout: ../layouts/Article.astro
title: A lightweight, self-hosted Sentry alternative
seoTitle: A Lightweight, Self-Hosted Sentry Alternative | Outpost
description: Compare Outpost with self-hosted Sentry. What each one needs to run, which Sentry SDKs keep working, and which features you give up.
checked: 2026-12-21
---

Outpost is an open-source, self-hosted error tracker for individuals and small teams. You keep your
Sentry SDKs, change the DSN, and run one container next to one PostgreSQL database. In return you give
up some of Sentry's features and its ability to grow across machines.

This page helps you decide whether to switch. When you have decided,
[Move from Sentry](/docs/guides/using/move-from-sentry/) has the steps.

## Is Outpost for you?

Outpost fits when:

- you want errors, logs, traces and uptime checks on a server you control
- your apps already use Sentry SDKs, or can
- one server is enough, and a short interruption during an upgrade is fine
- everyone who signs in may see every project

Stay with Sentry when:

- you depend on session replay, profiling, cron monitoring or release health
- you need high availability, or more than one server's worth of ingest
- teams must not see each other's projects
- you symbolicate native, iOS or Android crashes
- you work through issue tracker integrations, code owners or Sentry's web API

## What you have to run

| | Outpost | Self-hosted Sentry |
| --- | --- | --- |
| Services | 2: Outpost and PostgreSQL | 53 in the default Compose setup, 28 with the errors-only profile |
| Kafka, Redis and ClickHouse | Not needed | Included |
| Object storage | Not needed | Included (SeaweedFS) |
| Memory | A 2 GB server is enough to start. In our tests both containers together stayed under 1 GB | At least 16 GB of RAM and 16 GB of swap, 32 GB recommended |
| CPU | 2 cores to start | At least 4 cores |
| License | AGPL-3.0 | FSL-1.1, which becomes Apache-2.0 after two years |
| High availability | No | Not in the provided setup, which runs a single node of each service |

The Outpost figures come from [our own measurements](/docs/guides/running/hardware-requirements/), and
Sentry's are its published minimum. They are not a benchmark of one against the other. Sentry does much
more with that hardware.

Sources: Sentry's [self-hosted documentation](https://develop.sentry.dev/self-hosted/), and the
[Compose file](https://github.com/getsentry/self-hosted/blob/master/docker-compose.yml) and
[license](https://github.com/getsentry/self-hosted/blob/master/LICENSE.md) of its self-hosted repository.

## What keeps working

- **Sentry SDKs.** Outpost accepts errors, logs, transactions, spans and attachments from them. There are
  tested guides for [Angular, React, Vue, Next.js, Node.js, Spring Boot, Python and Go](/docs/quick-starts/connect-your-app/).
- **Source maps.** `sentry-cli` [uploads them](/docs/guides/using/upload-source-maps/) to Outpost, and
  Debug IDs match them to minified frames.
- **OpenTelemetry.** Outpost also accepts [logs and traces over OTLP/HTTP](/docs/reference/opentelemetry/).
  They do not create issues, so use a Sentry SDK for errors.

Outpost adds a [read-only MCP server](/docs/quick-starts/coding-agent/) for coding agents and a
[terminal interface](/docs/quick-starts/outpost-tui/).

[Sentry compatibility](/docs/reference/sentry-compatibility/) lists every item type, and what happens to
the ones Outpost ignores.

## What you give up

| Sentry feature | In Outpost |
| --- | --- |
| Session replay | No |
| Profiling | No |
| Cron monitoring | No |
| Release health, such as crash-free sessions | No |
| Native, iOS and Android symbolication | No |
| Code owners and issue tracker integrations | No |
| Alert rules | Only new issues and uptime incidents, through [Microsoft Teams or a webhook](/docs/guides/using/set-up-notifications/) |
| Organizations and teams | No, [everyone sees every project](/docs/learn/access/) |
| Web API | Only what `sentry-cli` needs to upload source maps |

Outpost also answers an SDK before it saves the data, so [a crash can lose queued
telemetry](/docs/learn/architecture/).

## What moving involves

1. [Run Outpost](/docs/quick-starts/run-outpost/) and create a project for each app.
2. Replace the Sentry DSN in each app with the project's Outpost DSN.
3. Point `sentry-cli` at Outpost if you upload source maps.
4. Set up notifications again, because alert rules do not carry over.

Existing issues and events stay in Sentry. You can move one app first and leave the others where they are.

Outpost is not affiliated with or endorsed by Sentry. "Sentry" is a trademark of Functional Software, Inc.

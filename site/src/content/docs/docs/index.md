---
title: Outpost documentation
description: Run Outpost, send it telemetry from your projects, and look up settings.
---

Outpost is self-hosted error tracking and observability. It receives telemetry from Sentry SDKs
and OpenTelemetry exporters, and runs as one container next to one PostgreSQL database.

To try it, [run Outpost](/docs/quick-starts/run-outpost/) with Docker Compose, then point a
[Sentry SDK](/docs/quick-starts/sentry-sdk/) or an
[OpenTelemetry exporter](/docs/quick-starts/opentelemetry/) at it.

To run it for real, [deploy with Docker Compose](/docs/guides/running/deploy-docker-compose/) or
[on Kubernetes](/docs/guides/running/deploy-kubernetes/). To switch apps that report to Sentry, see
[Move from Sentry](/docs/guides/using/move-from-sentry/).

These docs describe the latest Outpost Version. Newer features are marked with the version that
added them, so you can tell what an older installation has.

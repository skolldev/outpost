---
title: Send telemetry over OpenTelemetry
seoTitle: Send OpenTelemetry Logs and Traces over OTLP/HTTP
description: Send logs and traces to Outpost from an OpenTelemetry SDK over OTLP/HTTP.
sidebar:
  label: OpenTelemetry
  order: 9
---

[Start Outpost](/docs/quick-starts/run-outpost/) and sign in as an admin to create a project.

An [OpenTelemetry exporter](/docs/learn/what-outpost-is/#opentelemetry-exporters) sends log records and
spans. It does not create issues, which come only from Sentry SDKs.

## Create a Project

1. Open **Settings → Projects** and choose **New project**.
2. Enter a project slug, choose **OpenTelemetry** as the Platform, and choose **Create project**.
3. Copy the three variables under **OpenTelemetry**. They look like this:

   ```bash
   OTEL_EXPORTER_OTLP_ENDPOINT=https://outpost.example.com/api/<project-id>/integration/otlp
   OTEL_EXPORTER_OTLP_HEADERS=Authorization=Bearer%20<project-key>
   OTEL_METRICS_EXPORTER=none
   ```

## Configure the exporter

Set those three variables in your app’s environment and add the following settings.
If you’re using a shell, prefix each assignment with `export` so Node inherits all six variables.

```bash
OTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf
OTEL_SERVICE_NAME=shop-api
OTEL_RESOURCE_ATTRIBUTES=deployment.environment.name=production,service.version=1.0.0
```

The protocol has to be OTLP/HTTP, because some SDKs default to gRPC. The resource attributes name the
environment and the release, as [How data is mapped](/docs/reference/opentelemetry/#how-data-is-mapped)
explains.

## Example: Node.js

This example was run against Outpost 0.5 with `@opentelemetry/auto-instrumentations-node` 0.85 on Node 24. It
traces each HTTP request, and sends what `pino` logs as log records.

```bash
npm install @opentelemetry/api @opentelemetry/auto-instrumentations-node pino
```

```js title="app.js"
const http = require('node:http');
const logger = require('pino')();

http
  .createServer((req, res) => {
    logger.info('Hello from OpenTelemetry');
    res.end('hello');
  })
  .listen(3000);
```

Start the instrumented server in the shell where you set the variables.

```bash
node --require @opentelemetry/auto-instrumentations-node/register app.js
```

Leave the server running. In a second terminal, send a request.

```bash
curl http://localhost:3000/
```

## Check it

Open **Logs** in Outpost for the log records, and **Traces** for the spans. A log record written inside
a span carries its trace, so the two [link](/docs/learn/traces-and-logs/#how-they-link).

Nothing there? Check that the exporter uses OTLP/HTTP, and compare the endpoint and header with
**Settings → Projects**. If the settings match, [troubleshoot missing telemetry](/docs/guides/using/troubleshoot-missing-telemetry/).

## Next

- [Configure distributed tracing](/docs/guides/using/configure-distributed-tracing/)
- [Search and filter logs](/docs/guides/using/search-and-filter-logs/)
- [OpenTelemetry support](/docs/reference/opentelemetry/)

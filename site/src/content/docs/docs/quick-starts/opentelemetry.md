---
title: Send telemetry over OpenTelemetry
description: Send logs and traces to Outpost from an OpenTelemetry SDK over OTLP/HTTP.
sidebar:
  label: OpenTelemetry
  order: 3
---

You need a running Outpost, and an Admin's account to create a Project. [Run Outpost](/docs/quick-starts/run-outpost/)
starts one.

An [OpenTelemetry exporter](/docs/learn/what-outpost-is/#opentelemetry-exporters) sends Log Records and
Spans. It does not create Issues, which come only from Sentry SDKs.

## Create a Project

1. Open **Settings → Projects** and choose **New project**.
2. Enter a Project Slug, choose **OpenTelemetry** as the Platform, and choose **Create project**.
3. Copy the three variables under **OpenTelemetry**. They look like this:

   ```bash
   OTEL_EXPORTER_OTLP_ENDPOINT=https://outpost.example.com/api/<project-id>/integration/otlp
   OTEL_EXPORTER_OTLP_HEADERS=Authorization=Bearer%20<project-key>
   OTEL_METRICS_EXPORTER=none
   ```

## Configure the exporter

Set the three variables where your app runs, and add these:

```bash
OTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf
OTEL_SERVICE_NAME=shop-api
OTEL_RESOURCE_ATTRIBUTES=deployment.environment.name=production,service.version=1.0.0
```

The protocol has to be OTLP/HTTP, because some SDKs default to gRPC. The resource attributes name the
Environment and the Release, as [How data is mapped](/docs/reference/opentelemetry/#how-data-is-mapped)
explains.

## Example: Node.js

This example was run against Outpost 0.5 with `@opentelemetry/auto-instrumentations-node` 0.85 on Node 24. It
traces each HTTP request, and sends what `pino` logs as Log Records.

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

With the variables above set, start it with the instrumentation loaded, and send it a request:

```bash
node --require @opentelemetry/auto-instrumentations-node/register app.js
curl http://localhost:3000/
```

## Check it

Open **Logs** in Outpost for the Log Records, and **Traces** for the Spans. A Log Record written inside
a Span carries its Trace, so the two [link](/docs/learn/traces-and-logs/#how-they-link).

Nothing there? Check that the exporter uses OTLP/HTTP, and compare the endpoint and header with
**Settings → Projects**.

## Next

- [OpenTelemetry support](/docs/reference/opentelemetry/) lists the endpoints and how attributes are mapped
- [Traces and logs](/docs/learn/traces-and-logs/)

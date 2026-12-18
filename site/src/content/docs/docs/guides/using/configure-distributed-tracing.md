---
title: Configure distributed tracing
description: Pass trace context between two HTTP services and verify that both appear in one Outpost waterfall.
sidebar:
  order: 12
---

Start with one HTTP call, such as a checkout service calling a payments API. Both services need
to send traces to the same Outpost installation. Use a separate project for each service so you can tell them apart in the waterfall.

## Connect both services

1. Configure each service with its own [Sentry DSN](/docs/quick-starts/sentry-sdk/#create-a-project)
   or [OpenTelemetry exporter settings](/docs/quick-starts/opentelemetry/#configure-the-exporter).
2. Enable tracing on both sides. Instrument the HTTP client in checkout and the HTTP server in
   payments. Initialize the instrumentation before either handles a request.
3. In a test environment, configure the caller to sample the test requests and the receiver to
   honor the caller's sampling decision. Restore your usual [sampling](/docs/learn/sampling-and-retention/#sampling)
   settings after the check.

## Pass the trace context

Configure the caller to add trace headers to the request to payments. Configure the receiver to
read them before it starts its server span. Forward the headers through any proxy between them.

- **Sentry SDKs.** Preserve `sentry-trace` and `baggage`. For a browser calling a different origin,
  include the trusted API origin and port in
  [`tracePropagationTargets`](https://docs.sentry.io/platforms/javascript/tracing/distributed-tracing/).
  Allow the tracing headers in the API's CORS settings.
- **OpenTelemetry.** Enable [W3C Trace Context](https://opentelemetry.io/docs/concepts/context-propagation/)
  on both sides. If the SDK reads [`OTEL_PROPAGATORS`](https://opentelemetry.io/docs/specs/otel/configuration/sdk-environment-variables/),
  include `tracecontext`. Preserve `traceparent` and any `tracestate` header.
- **Sentry JavaScript calling OpenTelemetry.** If the SDK supports `propagateTraceparent`, enable
  it so the caller also sends `traceparent`. For cross-origin browser requests, allow that header
  on the API too.

## Verify one request

1. Trigger checkout once and note the time. Inspect the outgoing request to payments in your
   HTTP client's diagnostics or the browser's network panel. Check that the trace header reaches
   the receiver. The 32-character trace ID is the first field in `sentry-trace` and the second
   in `traceparent`, with fields separated by hyphens.
2. Open **Traces** in Outpost. Search for the root transaction name, such as `checkout`, and
   open the request at that time. Choose **Copy trace ID** beside the title and compare it with
   the ID from the header.
3. Find the outgoing HTTP span in the waterfall. The payments transaction should appear beneath
   it. Select each row and check **Project** to confirm which service recorded it.

If the two services appear in separate traces, compare the header before and after the proxy and
check that the receiver continues the incoming trace. If the payments transaction is missing
entirely, [check its exporter and sampling settings](/docs/guides/using/troubleshoot-missing-telemetry/).

## Next

- [Find a slow request](/docs/guides/using/find-a-slow-request/)
- [Search and filter logs](/docs/guides/using/search-and-filter-logs/)

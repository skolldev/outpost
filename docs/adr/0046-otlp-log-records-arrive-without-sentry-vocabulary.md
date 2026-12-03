# OTLP Log Records arrive without Sentry vocabulary

`POST /api/{projectId}/integration/otlp/v1/logs` exists for Projects instrumented only with OpenTelemetry, with no Sentry SDK anywhere. An ingest worker translates each request into the same Log Record payload a Sentry `log` item produces (#227, #323), so the log pipeline, store, live tail and queries serve both. But a translation that borrows Sentry's conventions leaks them into the data an OpenTelemetry user reads and filters. The rule is: a Log Record received over OTLP carries only what the exporter sent, plus the first-class fields Outpost derives from it. The Sentry-shaped payload is an internal format, not something the user sees.

## Decisions

- **Environment and Release travel as payload fields, not `sentry.*` Attributes.** The translator sets `environment` from `deployment.environment.name` (else `deployment.environment`) and `release` from `service.version`. `LogPipeline` takes an item's own `environment` and `release` before the `sentry.environment` and `sentry.release` Attributes Sentry SDKs send. An OTLP record's Attributes are exactly the resource, scope and record attributes, with the most specific level winning. The derived Environment and Release outrank any `sentry.*` attribute an exporter happens to send.
- **The level comes from `severity_number` when it is set** (1–4 trace, 5–8 debug, 9–12 info, 13–16 warn, 17–20 error, 21–24 fatal). `severity_text` is used, lowercased, only when the number is 0 or out of range. Exporters send `INFO` or `Warning`, while the Logs page and its filters use Sentry's lowercase level names, and levels match exactly (ADR 0018). The severity number is OpenTelemetry's canonical severity; the text is a display hint. `severity_number` is still stored as sent.
- **Errors are an OTLP `Status` with only `message` set**, protobuf-encoded for a protobuf request or one whose `Content-Type` is unsupported, and JSON (`{"message": "..."}`) for a JSON request. The OTLP spec says protobuf for every error, but also says a response uses the request's `Content-Type`. We follow the second rule, because a JSON client can't read a protobuf body.
- **The project key comes from `x-sentry-auth: sentry sentry_key=<key>`**, the header Sentry's own OTLP endpoint uses (#227). OTLP defines no credential, and every exporter can send any header.
- **OTLP outcomes have their own counter**, `outpost.ingest.otlp.requests{signal,outcome}`, so `outpost.ingest.envelopes` still counts only envelopes. A body that fails to decode in the worker was already counted `accepted` when the 200 went out, and is counted again as `malformed` (#323). This is the one exception to ADR 0021's "each envelope ends in exactly one outcome".
- **A request is decoded whole, not streamed.** Protobuf has no streaming parser for a repeated top-level message. The worker holds one decoded request and its translated payload at once, bounded by `outpost.ingest.max-envelope-decompressed-bytes`. This amends ADR 0021's "Parse as a stream" for OTLP bodies. Row budgeting still applies, because the payload is stored in budget-sized slices.
- **Settings shows the per-signal variables** (`OTEL_EXPORTER_OTLP_LOGS_ENDPOINT` / `_HEADERS`), not `OTEL_EXPORTER_OTLP_ENDPOINT`. The generic variable makes an exporter send traces and metrics to the same base, and those paths do not exist yet. Once `/v1/traces` lands, the generic variable becomes the one to show.

## Considered options

- **Write `sentry.environment` / `sentry.release` Attributes and leave `LogPipeline` untouched** (the first cut of #323). Rejected: every OTLP record showed two Attributes its exporter never sent, and the Logs page suggested them as filters.
- **Store `severity_text` verbatim** (#323 as written). Rejected: `level=error` matched no record from an exporter that sends `ERROR`.

## Consequences

- **`LogPipeline` now reads two payload fields that Sentry `log` items never carry.** Sentry ingest is unchanged, because those items fall through to the Attributes as before.
- **A record whose `severity_text` disagrees with its `severity_number` shows the number's level**, such as a record with text `CRITICAL` and number 17, which shows as `error`.

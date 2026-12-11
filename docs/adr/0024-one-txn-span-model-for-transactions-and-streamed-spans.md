# One txn/span model for transactions and streamed spans

Two ingest shapes carry tracing data: `transaction` items (a root span plus `spans[]`) and v2 `span` items (span streaming, the SDK v11 default). Both are stored in the same `txn`/`span` model, so Traces and Performance read one schema.

## Decisions

- **A streamed segment span becomes a `txn` row; every other streamed span becomes a `span` row.** Children usually arrive before their segment.
- **Streamed row ids are derived from `(project, trace, span id)`, not random.** That lets a child name its txn via `sentry.segment.id` without waiting for it, and lets an SDK retry dedupe on the primary key.
- **Web-vital and interaction spans are stored as spans, not segments** (`ui.webvital.*`, `ui.interaction.*`). They are measurements, not activities, so they stay out of Traces and Performance.
- **Promoted fields are stripped from stored payloads.** Fields with their own column are removed from the stored JSON, and `spans[]` is removed from a txn's payload, because children are rows of their own. Streamed attributes are stored under `data`, the same shape as a v1 span, so the UI reads both the same way.
- **Traces are not linked at ingest.** Correlation with errors and logs happens at query time by `trace_id`.
- **Typed attributes are flattened** from `{"key": {"type", "value"}}` to `{"key": value}`. Environment, release and span id come from the `sentry.*` attributes. *Amended by ADR-0055:* a span item's own `environment`, `release`, `op` and `segment_id` fields, which OTLP spans carry, take precedence over the `sentry.*` attributes; Sentry items carry no such fields.
- **A stored log record doubles as the SSE live-tail payload.** Its serialized snake_case fields match the `GET /logs` rows.

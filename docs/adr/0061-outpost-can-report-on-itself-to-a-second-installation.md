# Outpost can report on itself to a second Installation

We dogfood Outpost: the server and the UI carry the Sentry SDKs and can send their own errors, Log Records and Traces to another [[Outpost Installation]]. Nothing is ever sent to the Outpost project. No DSN is in the source or the published image, and without one no SDK starts.

- **Off unless `OUTPOST_SELF_MONITORING_SERVER_DSN` or `OUTPOST_SELF_MONITORING_UI_DSN` is set.** `SENTRY_DSN` is ignored: a host that sets it for its other applications has not asked for this. `OUTPOST_SELF_MONITORING_ENVIRONMENT` and `OUTPOST_SELF_MONITORING_TRACES_SAMPLE_RATE` (0 to 1, default 1) apply to both.
- **Internal.** The settings are left out of the user documentation and the changelog, and may change without notice.
- **The receiver is a second Installation.** An Installation that reports to itself turns a failing ingest into more ingest, and hides its own outages. Ingest requests, health probes and live tail are not traced either way.
- **The UI asks the server for its DSN**, because everyone runs the same image. The endpoint is anonymous, so that the sign-in page is covered too. The SDK is a lazy chunk that only a monitored Installation downloads, and the app does not wait for it.
- **URLs are scrubbed, not trusted.** `/invite/` and `/reset/` links are live credentials and query strings hold search text. The server keeps only the method and path of a request. The UI scrubs every envelope as it leaves, the one place that covers events, spans and breadcrumbs alike. Console output, clicked elements, headers, cookies and bodies are not collected.
- **SQL is recorded with placeholders**, through p6spy, which wraps the connection pool only while the server DSN is set. `logServerErrorDetail` is off at the same time, because Postgres error details quote the row that failed, and that row is telemetry.
- **`DEBUG` goes to the receiver and not to the console.** `INFO` is what an operator reads on stdout: lifecycle and state changes, a few lines an hour. `DEBUG` says what each batch, request or run did, at most one line for each, and never one per row or envelope. `WARN` is lost or late work, and is rate limited through `LogThrottle` where a client or an outage can repeat it.

## Consequences

- **SQL spans exist only inside a traced request.** Ingest workers, retention and uptime run outside one, so they report Log Records and Issues but no spans.
- **An `ERROR` log line is an Issue on the receiver.** Use it for faults of Outpost's own, not for a customer's unreachable site or a malformed payload.
- **UI stack traces are minified.** The build ships no source maps and CI cannot reach the receiver.

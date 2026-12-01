# Notification delivery mechanics

ADR-0005 makes delivery best-effort and asynchronous, ADR-0006 drops egress filtering, and ADR-0010 fixes the rate cap. This records how `NotificationService` implements them behind the `NotificationPublisher` seam.

## Decisions

- **There is one seam, with occurrence variants.** `NotificationPublisher.publish(NotificationOccurrence)` is the only thing other code calls. New trigger types are new sealed variants, not new methods, so the switch over variants stays exhaustive. `publish` hands off to a virtual-thread executor and returns. Errors are swallowed and logged. If the executor is shutting down, the notification is dropped rather than blocking ingest. Shutdown doesn't wait for in-flight sends, so a stranded `pending` row is accepted.
- **Callers send facts, the module enriches them.** Callers pass what they already hold. The module resolves Project name, slug and deep link (`NotificationContext`), so callers know nothing about payload shape or `outpost.public-url`. If the Project has vanished, nothing is announced.
- **Formatters register themselves by channel type.** Spring injects every `NotificationFormatter`, and `NotificationFormatters` indexes them by `channelType()`. An unknown type is a programming error, because the CHECK constraint and controller validation keep only known types in the table.
- **Format once per type, before any row is written.** A formatting failure can't strand a row at `pending`.
- **Generic JSON is a versioned public contract.** Keys are written explicitly, not derived from Jackson's naming strategy, so app config can't change the shape. Changes within `version: 1` are additive only (`docs/notifications/generic-json-payload.md`). Other formatters' layouts are presentation and free to change.
- **Teams posts use the Workflows envelope** (`{"type":"message","attachments":[{"contentType":"application/vnd.microsoft.card.adaptive",…}]}`), with Adaptive Card 1.4. A bare card or a legacy MessageCard gets a 400. Null facts are omitted, not shown as "null".
- **Matching rules.** An empty filter array matches everything. A non-empty `environment_filter` never matches a `null` environment, because `null = ANY(...)` is not true in SQL. This is intended.
- **Rate-cap reservation uses a per-channel advisory lock.** A delivery is any non-`suppressed` row. Count-and-insert is serialized by a transaction-scoped advisory lock keyed on the channel, in its own namespace (`0x4E4F5449`, "NOTI", distinct from `EventIssueLock`'s). The lock is released at commit, before the HTTP send. Over the cap, a `suppressed` row is recorded and nothing is sent.
- **Test sends prove the whole path.** They go through the same executor and formatter, bypass matching and the rate cap, re-check `enabled` (the channel may have changed while queued), and are awaited so the Admin sees the result inline. A disabled channel gets a 409, not a silent skip.
- **Each trigger fires once.** New-issue fires on the issue's insert (`xmax = 0`). Incident-started fires on the third consecutive failure, only when the incident row is inserted. Incident-resolved fires only when `RETURNING` shows an open incident actually closed. Monitors have no name, so the probed URL is the monitor's identity in summaries and payloads.
- **Sending retries in-process with linear backoff.** Any non-2xx response, timeout or connection error is retried, and comes back as a `Result`, never an exception.
- **The whole channel surface is Admin-only**, because a channel URL is a bearer credential returned unmasked (ADR-0006). URLs are only checked for being well-formed.
- **Notification history is pruned after 30 days**, whatever the telemetry retention policy says (#47).

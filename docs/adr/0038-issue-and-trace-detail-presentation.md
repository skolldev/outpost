# Issue and trace detail presentation

How the Issue detail and Trace detail pages arrange what the server returns. The storage model is ADR-0024; the queries are ADR-0026.

## Decisions

- **Exceptions and frames read newest first, like Sentry.** The primary (last) exception in a chain is shown first, and frames, which arrive oldest to newest, are reversed. The newest in-app frame with source context is expanded automatically. Each run of consecutive vendor frames, even a run of one, folds into a single row, so every frame shown unfolded is in-app; when no frame in an exception is in-app, nothing folds, because the SDK did not say which frames are the application's. If the frame expanded automatically is a vendor frame, its run opens with it. A banner reports missing source maps from the symbolicator's annotations (ADR-0023).
- **An Issue's logs are correlated by `trace_id`**, or failing that by a ±60 s window around the Event in the same Project.
- **The trace waterfall is keyed by `span_id`.** A transaction is its service's root span, and a downstream transaction hangs off an upstream span through `parent_span_id`; anything without a known parent is a root. If a span's id collides with a transaction's root span, the transaction wins. Each error is pinned to the node matching its `span_id`, or to the nearest root.
- **The trace window covers errors and logs, not just spans.** A trace can arrive with only those; spanning transactions alone would collapse the window to the epoch fallback and pile every log marker at the edge.
- **Browser resource spans (`resource.*`) are hidden by default.** Browser SDKs emit one per script, stylesheet and image, which drowns the waterfall; a toggle shows them.
- **The span panel flattens the OTel attribute bag** (`data`), so it shows keys like `http.method` instead of raw JSON. It omits keys that repeat a column already shown, and absolute-epoch resource-timing fields, which read as meaningless numbers. The `timestamp` and `start_timestamp` keys stay, shown as local times to the millisecond with the raw number in their title; a value reads as epoch seconds from 10⁹ (2001) and as epoch milliseconds from 10¹¹ to 10¹⁴, and any other value stays raw, since finer units would need guessing. Selection follows keyboard focus while the panel is open, replacing the history entry rather than adding one per row. The panel closes when its row leaves the waterfall; collapsing a parent only folds the row away, so the panel stays open and Escape returns focus to the nearest shown parent.
- **A duration label moves inside its bar** when the bar ends near the right edge, so it is never clipped.
- **Project names, not ids,** are shown wherever a trace or legend names a Project.

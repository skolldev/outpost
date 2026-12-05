# Competitor: HyperDX / ClickStack (researched 2026-12-05)

Baseline for Outpost: [outpost-baseline.md](outpost-baseline.md).

## 1. Positioning

HyperDX was acquired by ClickHouse and now ships as the UI of **ClickStack**:
ClickHouse, an OpenTelemetry Collector, and the HyperDX UI, with MongoDB for
app state. It ships as one Docker image (`clickstack-all-in-one`, needs at
least 4 GB RAM and 2 cores), as a Helm chart or separate components, as a
local mode that runs in the browser against an existing ClickHouse, or as a
managed service. The UI and collector are **MIT-licensed** and free to
self-host. ClickHouse sells **ClickHouse Observability**, which charges per
GB ingested (Scale tier: $0.20/GB list, $0.10/GB during beta; metrics charged
per million points; 30-day retention included), and **Managed ClickStack /
BYOC**, which charges for provisioned compute. RBAC, SAML SSO (Enterprise),
anomaly-detection alerts and AI Notebooks are managed-only or still in
preview. Ingest is **OpenTelemetry-first**, plus its own browser SDK for
session replay. It does not accept Sentry SDKs and has no Issue model. It is
built for platform and SRE teams who want SQL-native, high-cardinality logs,
traces and metrics at large volume and lower cost than Datadog or Elastic. It
is not an error tracker.

Sources: https://github.com/hyperdxio/hyperdx,
https://clickhouse.com/pricing/observability,
https://clickhouse.com/blog/clickstack-a-year-in-review-2025

## 2. Features Outpost is missing

Value = value to Outpost's target user (individuals and small or medium teams
using Sentry SDKs). Fit = fit with Outpost's constraints (single instance,
PostgreSQL only, small team).

| Feature | What it does | Value | Fit | Source |
|---|---|---|---|---|
| Lucene-style search with property syntax | Full-text search over logs and spans plus `field:value`, ranges (`Duration:>1000`), exists checks (`field:*`), `AND`/`OR`/`NOT`/`-`, quoted phrases and wildcards | High | Good (can compile to SQL over JSONB attributes plus GIN/trigram indexes) | https://clickhouse.com/docs/use-cases/observability/clickstack/search |
| SQL mode in search | Lets users type a raw SQL `WHERE` clause and choose `SELECT` columns in place of Lucene syntax | Med | Stretch (raw SQL against Postgres needs a sandbox: a read-only role, statement timeouts, an allow-listed schema) | https://clickhouse.com/docs/use-cases/observability/clickstack/search |
| Saved searches with tags and favorites | Named, tagged, per-user starred queries listed on their own page; alerts can attach to them | High | Good | https://clickhouse.com/docs/use-cases/observability/clickstack/search |
| Histogram group-by on search results | Splits the event-volume histogram by any field or SQL expression | Med | Good | https://clickhouse.com/docs/use-cases/observability/clickstack/search |
| Natural-language time picker | Accepts "1 hour ago", "yesterday", "last week"; dragging across the histogram zooms in; per-page time zone | Low | Good | https://clickhouse.com/docs/use-cases/observability/clickstack/search |
| Dashboard builder | Tiles for time series, number with sparkline, pie, heatmap, table and markdown, built from a visual builder (source, aggregation, filter, group-by) or raw SQL | High | Stretch (live aggregation over large Postgres tables gets slow without rollups) | https://clickhouse.com/docs/use-cases/observability/clickstack/dashboards |
| Dashboard variables and filters | Dashboard-wide Lucene or SQL filters, dropdown variables (single, multi-select, chained), click-to-filter, drill-down to Search, saved default time range | Med | Good, once dashboards exist | https://clickhouse.com/blog/whats-new-in-clickstack-october-2026.md |
| Preset dashboards | Built-in Services (HTTP, DB, errors), Kubernetes and ClickHouse dashboards, plus a gallery of importable OpenTelemetry runtime-metric dashboards (JVM, .NET, Go, Node) | Med | Good for Services. Kubernetes and runtime presets need metrics ingest first | https://clickhouse.com/docs/use-cases/observability/clickstack/dashboards |
| Dashboard import/export, API and Terraform | Dashboards as JSON, an external API to create and update them, a Terraform provider | Low | Good | https://clickhouse.com/blog/clickstack-a-year-in-review-2025 |
| Threshold alerts on searches | Fires when a saved search's match count crosses a threshold in a window. Comparisons include `>=`, `<`, `!=`, between and outside. Group-by (e.g. per service) yields one alert per value | High | Good (a scheduled count query per rule) | https://clickhouse.com/docs/use-cases/observability/clickstack/alerts |
| Threshold alerts on charts and SQL | Alerts on dashboard tiles or raw-SQL charts, evaluated every 1m to 1d, with grouped series alerted separately | High | Good (rules need a cost cap) | https://clickhouse.com/docs/use-cases/observability/clickstack/alerts |
| Alert evaluation history | Per-alert timeline showing each evaluation as fired (red) or ok (green) | Med | Good | https://clickhouse.com/docs/use-cases/observability/clickstack/alerts |
| Slack, PagerDuty and incident.io destinations | Slack via webhook (OSS) or API (Cloud); PagerDuty; incident.io | High | Good | https://clickhouse.com/docs/use-cases/observability/clickstack/alerts |
| Templated webhook bodies | Handlebars body templates with variables (`{{title}}`, `{{value}}`, `{{var.<column>}}`, `{{tags}}`), custom headers, inline template validation, "send test", a validation API endpoint | Med | Good | https://clickhouse.com/blog/whats-new-in-clickstack-october-2026.md |
| Event patterns (log clustering) | Clusters similar log lines or spans into templates with no regexes, so users can spot new or noisy patterns and the cause of volume spikes | High | Stretch (run Drain-style clustering in the JVM on a sampled, scoped window, e.g. one service and time range) | https://clickhouse.com/docs/use-cases/observability/clickstack/event_patterns |
| Event Deltas | Latency heatmap; drag a box over slow spans and it ranks the attributes that differ most from the rest; shows value distributions; filter/exclude drill-down | High | Stretch (sampled attribute histograms over span JSONB are feasible at small-team scale) | https://clickhouse.com/docs/use-cases/observability/clickstack/event_deltas |
| Latency heatmap tiles | Time × duration heatmap (log scale), plus a series mode with one row per group | Med | Good | https://clickhouse.com/docs/use-cases/observability/clickstack/dashboards |
| Service map | Service dependency graph built from traces, with latency percentiles and throughput; a focused map beside a trace's waterfall | Med | Good (derived from parent and child spans across services) | https://clickhouse.com/blog/clickstack-a-year-in-review-2025 |
| Session replay | DOM-based browser replay (rrweb-style) with console, network and errors on a timeline, input and text masking, user attribution, links to backend traces | High | Stretch (replay payloads are large; Postgres TOAST or bytea is workable at small scale; Sentry's replay envelope is the matching ingest path) | https://clickhouse.com/docs/clickstack/features/session-replay.md |
| Metrics ingest and charting | OTLP metrics (gauges, sums, histograms) through the collector, plus a StatsD/DogStatsD receiver and a span-metrics connector | Med | Stretch (time-series volume in Postgres needs rollups and partitioning) | https://clickhouse.com/blog/whats-new-in-clickstack-october-2026.md |
| PromQL queries (experimental) | PromQL in every chart type, Grafana-compatible macros | Low | Poor | https://clickhouse.com/blog/whats-new-in-clickstack-october-2026.md |
| OTLP trace ingest | Native OpenTelemetry traces (Outpost accepts OTLP logs only) | Med | Good | https://github.com/hyperdxio/hyperdx |
| Line-chart previous-period comparison | Overlays the prior period on time-series charts | Med | Good | https://clickhouse.com/blog/clickstack-a-year-in-review-2025 |
| Sample-aware aggregations | Corrects counts and percentiles for trace sampling using a sample-rate expression | Med | Good (Sentry sends `sample_rate`) | https://clickhouse.com/blog/whats-new-in-clickstack-march-2026 |
| Export rows as CSV/JSON | Select search results (checkboxes, shift-click) and export them | Low | Good | https://clickhouse.com/blog/whats-new-in-clickstack-october-2026.md |
| Attribute highlighting and links | Highlights chosen attributes in logs and traces with custom expressions; turns values into clickable links (e.g. to an internal admin tool) | Low | Good | https://clickhouse.com/blog/clickstack-a-year-in-review-2025 |
| Exception panel on logs and spans | Renders `exception.*` attributes as a structured panel; error rows highlighted red | Med | Good | https://clickhouse.com/blog/whats-new-in-clickstack-october-2026.md |
| Terminal CLI/TUI (`hdx`) | Search, live tail and dashboard rendering from the terminal | Low | Good | https://github.com/hyperdxio/hyperdx |
| Write-capable MCP tools | MCP manages dashboards, alerts and saved searches; adds `service_health`, pattern and attribute-diff tools and alert backtesting | Med | Good, once saved searches, alerts and dashboards exist | https://clickhouse.com/docs/clickstack/mcp.md |
| AI Notebooks (managed-only, preview) | Investigation notebook mixing natural language, generated queries and manual analysis | Low | Poor (managed-only upstream; needs an LLM dependency) | https://clickhouse.com/blog/whats-new-in-clickstack-march-2026 |
| Anomaly-detection alerts (managed-only, preview) | Alerts on deviation from a range learned from history; backtesting | Med | Stretch | https://clickhouse.com/docs/use-cases/observability/clickstack/alerts |
| RBAC and SAML SSO (managed-only) | Role-based access and SAML SSO on ClickHouse Cloud | Med | Stretch (OIDC is the realistic slice) | https://clickhouse.com/pricing/observability |

## 3. Top 5 gaps to close

1. **Key:value search language with saved searches.** It is the base for alerts, dashboards and MCP write tools, and it also covers Outpost's own "no tag model, no key:value query" gap in Issue search.
2. **Threshold alerts on saved searches and charts, sent to Slack and PagerDuty with templated webhooks.** Today Outpost only alerts on new Issues and uptime incidents, so "error-log rate > N per 5 minutes, per service" is the most-requested alert it can't express. A scheduled count query fits Postgres well.
3. **Event patterns (log clustering).** Small teams without log-parsing rules get the most from automatic pattern clustering, and running it in the JVM over a scoped, sampled window avoids any new infrastructure.
4. **Event Deltas over Transactions.** Outpost already stores span attributes and computes transaction statistics live, so a latency heatmap with "what differs in the slow ones" ranking builds on existing data and is a standout root-cause feature.
5. **Lightweight dashboard builder, starting with a Services preset.** Users can't build their own views today, and a builder with a few tile types, dashboard filters and a Services/Errors preset (with Postgres rollups where needed) covers most of what small teams want.

Session replay is high-value but a much larger project. It belongs on the
roadmap through the Sentry replay envelope rather than the HyperDX SDK.

## 4. Where Outpost is at parity or ahead

- **Error tracking:** Outpost groups Events into Issues by fingerprint, with resolve, ignore-at-ingest, users affected and per-release counts. ClickStack has no Issue model. It only shows exception panels on logs and spans.
- **Sentry SDK compatibility:** Outpost ingests Sentry envelopes directly (errors, transactions, streamed spans, logs, attachments) and does source-map symbolication with Debug IDs. ClickStack needs OpenTelemetry instrumentation and has no symbolication in OSS.
- **Releases:** releases are auto-created with issue counts per release. ClickStack has no release concept.
- **Uptime monitoring:** Outpost has built-in HTTP probes with incidents. ClickStack has none.
- **Operational weight:** one container plus PostgreSQL. The ClickStack all-in-one image bundles ClickHouse, MongoDB and a collector and needs at least 4 GB RAM.
- **Parity:** live tail of logs (SSE), logs correlated with traces, trace waterfall, an in-process MCP server, shareable URL state for filters, and per-project ingest keys with scoped API tokens.

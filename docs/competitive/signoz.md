# Competitor: SigNoz (researched 2026-12-05)

Baseline for Outpost: [outpost-baseline.md](outpost-baseline.md).

## 1. Positioning

SigNoz is an OpenTelemetry-native, all-in-one APM platform (traces, logs,
metrics, exceptions, dashboards, alerts) backed by ClickHouse. It is open-core:
the Community Edition is self-hosted and free (core under an open-source
license, enterprise code under a separate license in the same
[GitHub repo](https://github.com/SigNoz/signoz)). Self-hosting means running
ClickHouse (plus Keeper, which replaces ZooKeeper in new installs from v0.152),
the SigNoz OTel collector and the query service, via Docker Compose, systemd or
Helm. The Foundry CLI (Feb 2026) generates that stack from one `casting.yaml`
([changelog](https://signoz.io/changelog/2026-02-18-introducing-foundry-a-simpler-way-to-deploy-signoz-ub8ipzqlfpwizb79qmp7l80z)),
and a Nov 2026 notice tells OSS users to plan extra capacity before upgrading
([changelog](https://signoz.io/changelog/2026-11-04--action-required-oss-users-plan-for-extra-capacity-before-upgrading-v3sl7rcbpwwtrkuczl4ibg3r/)).
SigNoz Cloud Teams starts at $49/month, with usage billed per GB of logs and
traces ($0.30/GB at 15-day retention, up to $1.40/GB at 1 year) and per million
metric samples. Enterprise starts around $4k/month (dedicated, BYOC or
supported self-host) ([pricing](https://signoz.io/pricing/)). SAML/OIDC SSO,
fine-grained RBAC, anomaly alerts, multiple ingestion keys and audit logs are
paid features. Target user: platform and DevOps teams of any size that have
standardized on OpenTelemetry and want a Datadog alternative covering metrics
and infrastructure as well as application telemetry. It is an APM-first
product. Error tracking is a secondary "Exceptions" view, not a Sentry-style
issue workflow.

## 2. Features Outpost is missing

Value is judged for Outpost's target user (small and medium teams who want
Sentry-SDK observability without the operational weight). Fit is judged
against Outpost's constraints: one instance, Postgres only, small team.

| Feature | What it does | Value | Fit | Source |
|---|---|---|---|---|
| Slack / email / PagerDuty / Opsgenie alert channels | Send alert notifications to the common chat, mail and paging tools | high | good | https://signoz.io/docs/alerts/ |
| incident.io and Telegram channels | More notification targets (added Sep and Oct 2026) | low | good | https://signoz.io/changelog/2026-09-09-incidentio-added-as-a-new-alert-channel-p0mdff33y7e5n3qjuq8ac4k0/ |
| Threshold alert rules on logs and traces | Fire when a log count, span error count or p99 latency crosses a threshold | high | good | https://signoz.io/docs/alerts/ |
| Exception frequency alerts | Alert when a known exception type becomes more frequent (in addition to new types) | high | good | https://signoz.io/docs/userguide/exceptions/ |
| Anomaly alerts | Alert on deviation from a historical baseline (paid tier) | med | stretch | https://signoz.io/docs/alerts/ |
| Alert routing policies | Route notifications by label, severity or service owner | med | good | https://signoz.io/docs/alerts/ |
| Planned maintenance windows | Mute alerts during scheduled downtime | med | good | https://signoz.io/docs/alerts/ |
| Alert history | Timeline of past firings and resolutions per rule | med | good | https://signoz.io/docs/alerts/ |
| Alerts and dashboards as code | Manage rules through Terraform or a Kubernetes operator CRD | low | stretch | https://signoz.io/docs/alerts/ |
| OTLP traces ingest | Accept OpenTelemetry spans natively (Outpost accepts OTLP logs only) | high | good | https://signoz.io/docs/instrumentation/overview.md |
| Metrics ingest and Metrics Explorer | Store and query OTel/Prometheus metrics, with temporal and spatial aggregation | med | poor | https://signoz.io/docs/metrics-management/querying-metrics/ |
| Visual query builder | Filter expressions plus count, percentile and rate aggregations, group by, having, formulas, in time-series or table view | high | stretch | https://signoz.io/docs/userguide/query-builder-v5/ |
| Raw SQL / PromQL dashboard panels | Write ClickHouse SQL or PromQL for custom panels and alerts | low | stretch | https://signoz.io/docs/operate/clickhouse/clickhouse-queries/ |
| Saved views | Save and share explorer queries for logs and traces | med | good | https://signoz.io/changelog |
| Custom dashboards | Panel-based dashboards (time series, table, value, top list, geo map, scatter), with locking and templates | med | stretch | https://signoz.io/docs/dashboards/dashboard-templates/http-api-monitoring |
| Service map | Graph of dependencies between services, databases and queues, with failing edges highlighted | med | good | https://signoz.io/docs/instrumentation/overview.md |
| Per-service RED overview | Request rate, error rate and p50/p95/p99 latency per service and endpoint | med | good | https://signoz.io/docs/instrumentation/overview.md |
| External API monitoring | Detects outbound HTTP calls from span semantics; shows latency and errors per third-party domain | med | good | https://signoz.io/docs/external-api-monitoring/overview/ |
| Trace funnels | Define a sequence of spans and measure conversion and drop-off between steps | low | stretch | https://signoz.io/docs/trace-funnels/overview/ |
| Trace span attribute actions | Filter or group by a span attribute directly from span details | med | good | https://signoz.io/changelog/2026-01-21-traces-explorer-now-supports-attribute-actions-in-span-details-t07qkmvys6g611lq703pvgkz/ |
| Log pipelines | UI-configured parsing before storage (regex, grok, JSON, timestamp, severity, trace-id parsers), plus add, remove (PII), move and copy | med | stretch | https://signoz.io/docs/logs-pipelines/processors/ |
| AI / LLM trace thread view | Shows a chain of LLM spans as a conversation (messages, reasoning, tool calls) for `gen_ai.*`, OpenLLMetry, OpenInference and similar | med | good | https://signoz.io/changelog/2026-10-28-ai-traces-are-now-easy-to-read-with-the-new-thread-view-hwbst8fpnbmj0jw9hoov4dpd/ |
| LLM integration guides | Guides for OpenLLMetry, OpenLIT and Langtrace across many model providers and frameworks | low | good | https://signoz.io/docs/llm-observability/ |
| Infrastructure monitoring | Host and Kubernetes metrics, cloud integrations (AWS, GCP) with prebuilt dashboards | low | poor | https://signoz.io/changelog/2026-08-12-metrics-support-for-gcp-integration-fts034prj5p6sbvyw544j5ng/ |
| Per-signal retention | Separate retention periods for logs, traces and metrics (per log source on Enterprise) | med | good | https://signoz.io/docs/userguide/retention-period/ |
| Google Workspace SSO | OAuth sign-in with group-to-role mapping (Community Edition) | med | good | https://signoz.io/docs/manage/administrator-guide/sso/overview/ |
| OIDC / SAML SSO | Keycloak, Okta and similar providers with role mapping from groups or claims (paid tier) | high | good | https://signoz.io/docs/manage/administrator-guide/sso/user-guides/oidc-keycloak/ |
| Custom roles / fine-grained RBAC | Managed admin, editor and viewer roles plus custom roles with granular permissions | med | stretch | https://signoz.io/docs/manage/administrator-guide/iam/roles/ |
| Viewer role | Read-only users (Outpost has only Admin and Member) | med | good | https://signoz.io/docs/manage/administrator-guide/iam/roles/ |
| Multiple ingestion keys with rate limits | Per-key ingest quotas (paid tier) | med | good | https://signoz.io/pricing/ |
| Audit logs | Record of user actions (Enterprise) | low | good | https://signoz.io/pricing/ |
| AI assistant ("Noz") | In-product AI teammate for investigation (Cloud) | low | stretch | https://signoz.io/changelog/2026-06-18-noz-signozs-ai-teammate-now-available-to-all-cloud-users-df6noereaben2w8ov498srbe/ |
| Coding-agent plugin | Packages SigNoz MCP and skills as a plugin for AI coding agents | low | good | https://signoz.io/changelog/2026-08-26-the-signoz-plugin-for-ai-coding-agents-icfzo4u9rdvup8lxb8uh8xpx/ |

## 3. Top 5 gaps to close

1. **Slack, email and PagerDuty alert channels.** These are the default
   destinations for SigNoz's audience and for Outpost's. Without them, Teams
   and webhook-only alerting is the first thing a small team would miss, and
   each channel is a small adapter on top of the existing notification fan-out.
2. **Threshold and frequency alert rules, with alert history.** "Error count
   for issue X > N in 5 min", "log count by severity" and "p95 latency over a
   limit" can all be computed from the Postgres data Outpost already stores.
   They turn Outpost from a place you check into a system that tells you when
   something is wrong.
3. **OIDC SSO, with Google as the first provider.** SigNoz gives away Google SSO
   and charges for OIDC and SAML. Free OIDC in an AGPL single-instance product
   is a cheap way to stand out for teams already on Keycloak, Authentik or
   Google.
4. **OTLP traces ingest.** Outpost already accepts OTLP logs. Accepting OTLP
   spans into the existing span model would let OTel-instrumented services
   (SigNoz's whole audience) adopt Outpost without switching SDKs, at no
   infrastructure cost.
5. **Saved views and a lightweight query builder over logs and spans.** A
   key:value filter, group by attribute, and count or percentile over time
   covers most of what small teams use SigNoz's query builder for. It also
   lays the groundwork for alert rules and any future dashboards.

Honorable mention: a **service map and per-service RED overview** built from
stored spans. It fits well, but matters less until OTLP traces bring in more
multi-service users.

## 4. Where Outpost is at parity or ahead

- **Error tracking depth (ahead).** SigNoz groups exceptions only by
  service, type and message, and stack traces depend on the SDK
  ([exceptions docs](https://signoz.io/docs/userguide/exceptions/)). Outpost
  has fingerprinted Issues with resolve and ignore states (ignore drops events
  at ingest), culprit detection, breadcrumbs, request and user context,
  users-affected counts, attachments and per-release issue counts.
- **Sentry SDK compatibility and JS source maps (ahead).** Outpost ingests
  Sentry envelopes and does `sentry-cli` source-map symbolication natively.
  SigNoz expects OpenTelemetry instrumentation.
- **Uptime monitoring (ahead).** Outpost runs built-in HTTP probes with
  incidents and latency history. SigNoz's docs list no first-party synthetic
  checks.
- **Operational weight (ahead).** Outpost is one container plus Postgres.
  SigNoz needs ClickHouse, Keeper and a collector, and has had breaking
  upgrade notices in 2026 (schema migrator replacement, ClickHouse version
  bump, extra capacity before upgrading).
- **Licensing of admin features (ahead).** Outpost's API tokens, invitations
  and roles are all in the AGPL build, while SigNoz keeps SAML, OIDC and
  fine-grained RBAC in paid tiers.
- **Parity.** Live log tail, log-to-trace correlation, trace waterfall, trace
  search, and an MCP server for AI agents (SigNoz shipped its own in May 2026:
  [changelog](https://signoz.io/changelog/2026-05-01-introducing-the-signoz-mcp-server-r5iwnkpxtsz88akwt6abqddn/)).

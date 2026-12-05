# Outpost feature baseline (2026-12-05)

Reference for competitor gap analysis. What Outpost has today.

**Positioning:** self-hosted, single-tenant, single instance, one container +
PostgreSQL only (no Kafka/Redis/ClickHouse/object store, by ADR). AGPL. Target:
individuals and small/medium teams that want Sentry-SDK observability without
Sentry's operational weight. Spring Boot backend, Angular UI.

## Ingest
- Sentry envelope protocol: errors, transactions, streamed spans (v2), logs,
  attachments. Client reports counted, not stored.
- OTLP logs (JSON). No OTLP traces/metrics noted.
- `sentry-cli` source map upload (chunk upload, artifact bundles, Debug IDs).
- NOT supported: minidumps / native crashes, CSP/security reports, session
  replay, profiling, metrics, cron check-ins, user feedback, sessions/release
  health.

## Errors
- Events grouped into Issues by fingerprint; culprit detection; stack traces;
  breadcrumbs; request/user context; attachments.
- JS symbolication via source maps at ingest. No JVM/ProGuard, dSYM, native,
  Python etc. symbolication beyond what SDKs send.
- Issue statuses: unresolved / resolved / ignored (ignore drops future events at
  ingest). No snooze-with-conditions, resolve-in-release, regression detection,
  comments, assignment, audit trail.
- Issue search: title/culprit text match. No tag model, no key:value query
  language, no tag value distributions.
- Users-affected count, per-release issue counts, 14-day sparkline.

## Logs
- Structured Log Records with severity, body, attribute filters, timeline with
  brush, live tail (SSE), correlated to Trace/Span.

## Tracing / performance
- Transactions and spans, waterfall view, span attributes, correlated events &
  logs per trace. Transaction-group statistics (performance page) computed live.
- Trace search. No service map, no web vitals dashboards, no N+1/perf issue
  detection, no profiling.

## Releases
- Releases auto-created on ingest; issue counts per release. No deploys,
  commits/suspect commits, release health (crash-free sessions/users).

## Uptime
- Per-project HTTP probes, latency history, incidents after 3 consecutive
  failures, daily rollups. No multi-region, no status pages, no SSL/heartbeat/
  cron monitoring, no TCP/DNS/keyword checks noted.

## Alerting / notifications
- Channels: Microsoft Teams Adaptive Card, generic JSON webhook. Events: new
  Issue, Incident start/resolve. Per-project scoping, fixed per-channel rate cap.
- No Slack, email alerts, PagerDuty/Opsgenie, Discord; no metric/threshold alert
  rules, no regression/frequency alerts, no on-call.

## Access / admin
- Session auth, Admin/Member roles, invitations and admin-minted
  password resets, both as one-time links shown once in the UI and passed on
  out of band.
- No SMTP / email of any kind (ADR-0013, ADR-0041): no email alerts, no emailed
  invites, no self-service "forgot password".
- Per-project revocable DSN keys; Personal & Installation API tokens with
  scopes, expiry, last-use.
- No SSO/SAML/OIDC, no teams, no per-project permissions, no audit log.
- Data retention: one installation-wide time window.

## Integrations / API
- MCP server (in-process) + Agent API serving the same tools over HTTP:
  issue search/context, raw event, log search, trace, transaction search,
  performance overview, uptime status, project list.
- `/api/internal/**` undocumented; no public documented REST/OpenAPI.
- No issue-tracker integrations (GitHub/Jira/Linear), no source code links,
  no AI root-cause analysis.

## UX
- Cross-cutting project / environment / time-range filters in URL; shareable
  links; light/dark; in-app changelog ("What's new").
- No dashboards builder, no saved queries, no discover/query builder.

## Known internal gaps (TODO.md)
- No per-project rate limiting / quotas, grouping has no migration path,
  retention only by time.

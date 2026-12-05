# Competitor: Sentry (researched 2026-12-05)

Baseline for Outpost: [`outpost-baseline.md`](outpost-baseline.md).

## 1. Positioning

Sentry is the reference product that Outpost's ingest protocol comes from. Most
customers use the SaaS (sentry.io). Its plans are Developer (free, 1 user), Team
($26–29/mo), Business ($80–89/mo) and Enterprise (custom price). Usage is billed
on quotas for errors, spans, logs, replays, profiling hours and monitors. Seer,
the AI add-on, needs a paid plan and moves to credit-based pricing on 2026-12-08
([pricing](https://sentry.io/pricing/)).

Self-hosted Sentry is licensed under the Functional Source License (FSL), which
converts to Apache 2.0 after two years. Sentry describes it as the Business plan
without software limits, but Seer and other AI/ML features are not included. It
runs as a large Docker Compose stack: Kafka, ClickHouse, Redis, Snuba, Relay,
Symbolicator, Postgres, SeaweedFS, Vroom, Taskbroker and others. The minimum
host is 4 cores with 16 GB RAM plus 16 GB swap; Sentry recommends 32 GB
([self-hosted](https://develop.sentry.dev/self-hosted/)). An experimental
`errors-only` Compose profile shrinks the stack to issues, alerts, integrations
and Discover.

Sentry targets every size of engineering organisation. It is broad and polished,
and its self-hosted option is expensive to operate. Outpost's pitch rests on
that operational weight.

## 2. Features Outpost is missing

Value is measured for Outpost's target user (individuals and small/medium teams
that self-host). Fit is measured against Outpost's constraints: one instance,
Postgres only, small team. "Poor" fit means the feature needs heavy storage or
compute, or depends on hosted or ML infrastructure.

### Errors / issues

| Feature | What it does | Value | Fit | Source |
|---|---|---|---|---|
| Resolve in next/current/specific release, resolve via commit | Ties a resolution to a release; only recurrences in that release or later reopen the Issue | high | good | https://docs.sentry.io/product/issues/states-triage/ |
| Regression detection (Regressed state) | A resolved Issue that recurs moves automatically to Regressed and is flagged for triage | high | good | https://docs.sentry.io/product/issues/states-triage/ |
| Conditional archive (snooze) | Archive until escalating, for a set time, until N events, or until N users | high | good | https://docs.sentry.io/product/issues/states-triage/ |
| Escalating detection | Forecasts each Issue's volume and flags spikes above the forecast | med | good (simple baseline in SQL) | https://docs.sentry.io/product/issues/states-triage/ |
| New / Ongoing / For Review triage states | Inbox-style "not yet reviewed" queue and marker | med | good | https://docs.sentry.io/product/issues/states-triage/ |
| Issue priority | Automatic high/med/low actionability ranking | med | good (heuristic) | https://docs.sentry.io/product/issues/issue-priority/ |
| Assignment + ownership rules | Assign Issues to users or teams; auto-assign by path/module/url/tag globs | med | good | https://docs.sentry.io/product/issues/ownership-rules/ |
| CODEOWNERS import | Derives owners from the repo's CODEOWNERS file through code mappings (Business plan) | low | stretch (needs SCM integration) | https://docs.sentry.io/product/issues/ownership-rules/ |
| Suspect commits | Names the commit and author most likely to have caused an Issue | med | stretch (needs commit data per release) | https://docs.sentry.io/product/issues/suspect-commits/ |
| Merge / unmerge Issues | Combine fingerprints into one Issue manually, or split them apart | high | good | https://docs.sentry.io/concepts/data-management/event-grouping/ |
| Server-side fingerprint & stack-trace rules | Project-level rules that rewrite grouping and mark frames in-app or out of app | high | good | https://docs.sentry.io/concepts/data-management/event-grouping/ |
| AI similarity grouping | Embeds the message and frames to merge new hashes into semantically similar Issues | low | poor (embedding model) | https://docs.sentry.io/concepts/data-management/event-grouping/ |
| Tag model + `key:value` search language | Search by tags, `!`, wildcards, comparisons, value lists, and AND/OR in Explore | high | good (Postgres JSONB/GIN) | https://docs.sentry.io/concepts/search/ |
| Issue Views (saved searches) | Saved, shareable Issue queries shown as tabs | med | good | https://docs.sentry.io/product/issues/issue-views/ |
| Performance issues (N+1 DB, N+1 API, slow/consecutive DB, render-blocking asset, main-thread I/O…) | Detects anti-patterns in transactions at ingest and creates Issues from them | high | good (span analysis at ingest) | https://docs.sentry.io/product/issues/issue-details/performance-issues/ |
| Endpoint / function regression issues | Raises an Issue when an endpoint's latency regresses | med | stretch | https://docs.sentry.io/product/issues/issue-details/performance-issues/ |
| Inbound filters | Drop events at ingest from browser extensions, crawlers, localhost, legacy browsers, IPs/CIDRs, releases, or messages | high | good | https://docs.sentry.io/concepts/data-management/filtering/ |
| Delete & discard | Delete an Issue and discard its future events | low | good (close to Outpost's ignore) | https://docs.sentry.io/product/issues/states-triage/ |
| Server-side data scrubbing (default + advanced rules) | Redacts PII and secrets before storage, using regexes and selectors | high | good | https://docs.sentry.io/security-legal-pii/scrubbing/ |
| Native/mobile symbolication (dSYM, ProGuard, minidumps) | Resolves native and obfuscated stack traces | med | stretch (Symbolicator-class work) | https://develop.sentry.dev/self-hosted/ |

### Releases

| Feature | What it does | Value | Fit | Source |
|---|---|---|---|---|
| Release health (sessions) | Crash-free sessions/users and adoption per release, from SDK session envelopes | high | good (aggregate session counts) | https://docs.sentry.io/product/releases/health/ |
| Commits & deploys | Records the commits in a release (via `sentry-cli`) and its deploys per environment; deploy notifications | med | good | https://docs.sentry.io/product/releases/associate-commits/ |

### Tracing, profiling, metrics, replay

| Feature | What it does | Value | Fit | Source |
|---|---|---|---|---|
| Explore: span query builder | Aggregations (count, avg, p50–p99), group-by, equations and charts over spans | high | stretch (Postgres aggregation at volume) | https://docs.sentry.io/product/explore/ |
| Web Vitals / pre-built dashboards | Curated frontend, backend, mobile and AI performance dashboards | med | good | https://docs.sentry.io/product/dashboards/ |
| Application Metrics | Counters, gauges and distributions from the SDK, linked to traces; queryable and alertable | med | stretch | https://docs.sentry.io/product/metrics/ |
| AI agent / MCP server monitoring | Dashboards for LLM calls, tool calls and token usage, built from gen_ai spans | med | good (views over existing spans) | https://docs.sentry.io/product/agents/ |
| Profiling (continuous, UI) | Function-level flame graphs linked to spans; function regressions | med | poor (high-volume stack samples) | https://docs.sentry.io/product/profiling/ |
| Session Replay (web + mobile) | DOM/video-like session playback with errors, network and console on its timeline; rage/dead clicks | med | poor (large blob storage; no object store) | https://docs.sentry.io/product/session-replay/ |
| Log & trace drains | Ingest logs and traces from platforms where an SDK can't run | low | good | https://docs.sentry.io/product/drains/ |

### Logs

| Feature | What it does | Value | Fit | Source |
|---|---|---|---|---|
| Log aggregates & group-by charts | count/sum/avg charts grouped by attributes; regex search | med | good | https://docs.sentry.io/product/logs/ |
| Log export | Export query results as CSV/JSONL (up to 10k rows) | low | good | https://docs.sentry.io/product/logs/ |

### Monitors & alerts

| Feature | What it does | Value | Fit | Source |
|---|---|---|---|---|
| Cron monitors | SDK/CLI/HTTP check-ins with crontab or interval schedules; alerts on missed, failed and timed-out runs | high | good (small table + scheduler) | https://docs.sentry.io/product/monitors-and-alerts/monitors/crons/ |
| Uptime: methods, headers, body, assertions | Non-GET checks, custom headers, assertions on status, headers and JSON body | med | good | https://docs.sentry.io/product/monitors-and-alerts/monitors/uptime-monitoring/ |
| Uptime: multi-region | Rotates checks across regions to avoid false positives | low | poor (single instance) | https://docs.sentry.io/product/monitors-and-alerts/monitors/uptime-monitoring/ |
| Uptime auto-detection & trace spans | Creates a monitor for the most-seen hostname; every check emits an `uptime.request` span | low | good | https://docs.sentry.io/product/monitors-and-alerts/monitors/uptime-monitoring/ |
| Metric monitors (threshold / % change / anomaly) | Alert on error count, span latency, log count or metric queries | high | good (threshold) / stretch (anomaly) | https://docs.sentry.io/product/monitors-and-alerts/ |
| Alert rules on Issue lifecycle | Triggers on regression, escalation, frequency or users affected, with tag filters | high | good | https://docs.sentry.io/product/monitors-and-alerts/alerts/ |
| Slack, Discord, PagerDuty, Opsgenie, Telegram, email alerts | Native notification integrations | high | good | https://docs.sentry.io/organization/integrations/ |
| Issue-tracker integrations (GitHub, GitLab, Jira, Linear…) | Create or link external tickets; two-way status sync | med | good | https://docs.sentry.io/organization/integrations/ |
| SCM integrations (GitHub/GitLab/Bitbucket) | Commit tracking, stack-trace links to source, resolve via PR | med | good | https://docs.sentry.io/organization/integrations/ |
| Data forwarding (SQS, Splunk, Segment) | Forward events to external systems | low | good | https://docs.sentry.io/organization/integrations/ |

### Dashboards, UX, user feedback

| Feature | What it does | Value | Fit | Source |
|---|---|---|---|---|
| Custom dashboards | Widget builder over errors, spans, logs and metrics, with global filters, revisions and team edit rights | med | stretch | https://docs.sentry.io/product/dashboards/ |
| Saved/starred Explore queries | Shareable saved queries across logs, traces and metrics | med | good | https://docs.sentry.io/product/logs/ |
| User Feedback (widget, crash modal, API) | Users submit a description, screenshot and email, linked to errors/replay; feedback inbox with triage and spam filtering | med | good (envelope item + inbox) | https://docs.sentry.io/product/user-feedback/ |
| Sentry Toolbar | In-page dev toolbar that shows a page's issues and feature flags | low | good | https://docs.sentry.io/product/sentry-toolbar/ |

### AI (Seer)

| Feature | What it does | Value | Fit | Source |
|---|---|---|---|---|
| Autofix: root-cause analysis + PR generation | Analyses Issues, proposes a root cause, opens PRs or hands off to Claude Code, Cursor or Copilot | med | stretch (bring-your-own LLM key; Outpost's MCP already covers part) | https://docs.sentry.io/product/ai-in-sentry/seer/ |
| Seer Agent | Natural-language investigation that can archive Issues and build dashboards or monitors; works in Slack | low | stretch | https://docs.sentry.io/product/ai-in-sentry/seer/ |
| AI dashboard generation, feedback summaries | Builds dashboards and summarises feedback from prompts | low | stretch | https://docs.sentry.io/product/dashboards/ |

### Access control & admin

| Feature | What it does | Value | Fit | Source |
|---|---|---|---|---|
| Teams + per-project access | Projects visible only to their teams; Team Admin/Contributor roles | med | good | https://docs.sentry.io/organization/membership/ |
| Richer org roles (Owner/Manager/Billing) | Graded org permissions | low | good | https://docs.sentry.io/organization/membership/ |
| SSO: Google/GitHub, SAML2, SCIM | Federated login and user provisioning (SAML/SCIM on Business) | med | good (OIDC first) | https://sentry.io/pricing/ |
| Per-project rate limits / quotas, spend controls | Cap ingest per project or key | med | good | https://sentry.io/pricing/ |
| Stats page | Accepted, filtered and rate-limited event volume per project | med | good | https://docs.sentry.io/product/stats/ |

## 3. Top 5 gaps to close

1. **Release-aware Issue workflow: resolve in release, Regressed state, conditional archive.**
   These are the core of Sentry's triage loop; without them "resolved" carries
   no meaning across deploys. They need only Postgres state that Outpost
   already models.
2. **Tag model with a `key:value` search language and tag value distributions.**
   Search drives everything else (saved views, alert filters, dashboards).
   JSONB with GIN indexes makes it a natural fit for Postgres.
3. **Alert rules plus Slack/email/PagerDuty/Discord channels.**
   Teams/webhook only covers few teams, and the rule types (regression,
   frequency, users affected, error-count threshold) are what turn
   collected data into action.
4. **Cron monitors (check-ins).**
   Users can already send check-ins from Sentry SDKs. The feature is
   cheap to build (a check-in table plus the existing scheduler) and pairs
   naturally with the uptime monitoring Outpost already has.
5. **Performance issue detection (N+1 queries/API calls, slow/consecutive DB).**
   Outpost already stores spans, so running detectors at ingest turns passive
   traces into actionable Issues, which small teams value most.

Close runners-up: release health from session envelopes; server-side
fingerprint rules with merge/unmerge; inbound filters and server-side PII
scrubbing.

## 4. Where Outpost is at parity or ahead

- **Operational footprint:** one container plus Postgres, against Sentry's
  roughly 70-service stack that needs 16–32 GB RAM. Even Sentry's
  experimental errors-only profile drops traces and logs, which Outpost keeps.
- **Licensing:** AGPL (OSI open source) against FSL (source-available, with
  a non-compete clause for two years).
- **AI/agent access when self-hosted:** Outpost ships an in-process MCP server
  and Agent API. Self-hosted Sentry has no Seer or AI features at all.
- **Logs:** structured logs with attribute filters, trace correlation and a
  real SSE live tail. Sentry offers only auto-refresh, capped at 100 logs/s
  and 10 minutes. Outpost also ingests OTLP logs.
- **Core error tracking parity:** envelope ingest, fingerprint grouping, JS
  source maps with Debug IDs and `sentry-cli` upload, breadcrumbs, context,
  attachments, trace waterfall, and HTTP uptime with incidents after 3
  consecutive failures (the same default as Sentry).
- **Ingest-time ignore** drops future events of an ignored Issue, matching
  Sentry's "Delete and Discard".
- **No quotas or sampling:** no per-event billing, and logs or charts are never
  sampled or extrapolated.

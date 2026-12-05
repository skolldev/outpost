# Competitor: Better Stack (researched 2026-12-05)

Sources are Better Stack's own product pages, docs and changelog. Outpost
capabilities come from `outpost-baseline.md`.

## 1. Positioning

Better Stack is a **SaaS-only** observability and incident-response suite
hosted in US, EU and Singapore regions. There is no self-hosted edition. The
closest options are Enterprise custom-cluster or VPC deployments and keeping
logs in your own S3 bucket. It bundles six products: Uptime (monitors and
heartbeats), Telemetry (logs, traces and metrics, queried with SQL or PromQL,
with dashboards), Error Tracking (accepts Sentry SDKs and is marketed at about
1/6 the cost of comparable tools), Real User Monitoring and session replay,
Status Pages, and Incident Management/On-call ("Responders"). Since 2025–26 it
leads with "AI SRE" features. A free tier covers 10 monitors, 10 heartbeats,
1 status page, 100k exceptions/month and 3 GB of logs. Paid usage is metered
per GB or per exception, and on-call costs about $29 per responder per month.
Its target is startup-to-mid-market engineering and SRE teams that want one
vendor for monitoring, paging and public status communication. Its customers
accept a hosted service. Outpost's users want to self-host instead.
(https://betterstack.com/pricing)

## 2. Features Outpost is missing

Value is to Outpost's target user (individuals and small/medium teams that
self-host). Fit is against Outpost's constraints (one instance, Postgres only,
small team).

### Uptime monitoring

| Feature | What it does | Value | Fit | Source |
|---|---|---|---|---|
| Heartbeat / cron monitors | Secret URL pinged by a job. Missing ping after period + grace opens an incident. `/fail` and exit code + output body supported | high | good | https://betterstack.com/docs/uptime/cron-and-heartbeat-monitor/ |
| Keyword monitor | Fails when the response body does or doesn't contain a string | high | good | https://betterstack.com/docs/uptime/ |
| SSL certificate and domain-expiry monitors | Alerts before a cert or domain registration expires | high | good | https://betterstack.com/docs/uptime/ |
| TCP/UDP port, ping, DNS, SMTP/IMAP/POP3 monitors | Non-HTTP reachability checks | med | good (UDP/ICMP need container capabilities, so stretch) | https://betterstack.com/uptime |
| API monitor (multi-step) | Chained HTTP requests with assertions | med | good | https://betterstack.com/docs/uptime/ |
| Playwright browser-transaction monitor | Runs a Playwright script in real Chrome on a schedule | med | poor (headless Chrome in the single container) | https://betterstack.com/uptime |
| Multi-location checks with quorum | Checks from at least 4 locations. Incident only when at least 3 fail | med | poor (one instance has one vantage point) | https://betterstack.com/docs/uptime/locations-and-regions.md |
| Configurable confirmation / recovery period | Per-monitor time before opening or auto-resolving an incident (Outpost hard-codes 3 failures) | med | good | https://betterstack.com/docs/uptime/ |
| Request customization | Per-monitor timeout, headers, HTTP auth, body/method, cache busting | high | good | https://betterstack.com/docs/uptime/ |
| Failure evidence | Screenshot of the down page, error message, traceroute/MTR on timeouts | med | stretch (error message is easy. Screenshot needs a browser) | https://betterstack.com/uptime |
| Maintenance windows / pause | Scheduled windows (from/to, weekdays, timezone) that suppress alerts | high | good | https://betterstack.com/docs/uptime/pausing-monitors-and-maintenances |
| 30-second check frequency, per-monitor | Fast per-monitor check interval | low | good | https://betterstack.com/pricing |
| Embeddable uptime badge | SVG badge (for example in a GitHub README) showing a monitor's status | low | good | https://betterstack.com/docs/uptime/ |

### Status pages

| Feature | What it does | Value | Fit | Source |
|---|---|---|---|---|
| Public status page | Branded page of components driven by monitors, with an uptime history bar | high | good | https://betterstack.com/status-page |
| Manual incident / status updates and announcements | Post incident updates, degradations and scheduled maintenance to the page | high | good | https://betterstack.com/status-page |
| Subscriptions | Visitors subscribe by email, webhook, RSS or JSON API, to the whole page or to chosen components | med | good (needs SMTP, which Outpost lacks) | https://betterstack.com/docs/uptime/ |
| Custom domain | Serve the page on your own subdomain through a CNAME | med | stretch (TLS and host routing for a single container) | https://betterstack.com/status-page |
| Private pages | Password, IP-allowlist or SSO protection | low | good (password/IP) | https://betterstack.com/status-page |
| Custom CSS/JS, translations, embedded charts | Theming, localized pages, response-time charts on the page | low | good | https://betterstack.com/docs/uptime/ |
| Third-party service status | Show upstream vendors' status alongside your own components | low | stretch | https://betterstack.com/docs/uptime/ |

### Incident management / on-call

| Feature | What it does | Value | Fit | Source |
|---|---|---|---|---|
| Incident acknowledge / comment / timeline | Ack stops escalation. Comments and a timeline of each incident down to the second | high | good | https://betterstack.com/docs/uptime/ |
| Escalation policies | Multi-step rules by time, availability, severity and origin | med | good | https://betterstack.com/incident-management |
| On-call schedules | Rotations, overrides, "request cover", Google/Outlook calendar sync | med | stretch (small teams often skip it) | https://betterstack.com/incident-management |
| Phone call / SMS / push alerts | Unlimited voice and SMS, plus native iOS/Android apps | med | poor (needs a telephony provider and mobile apps) | https://betterstack.com/uptime |
| Slack incident workflows | Create, ack and resolve from Slack. Per-incident channels and threads | high | good (Slack channel first) | https://betterstack.com/incident-management |
| Incident merging / alert grouping | Simultaneous incidents grouped so one ack covers them | med | good | https://betterstack.com/uptime |
| Runbooks | To-do list posted when an incident triggers | low | good | https://betterstack.com/incident-management |
| Post-mortems (AI-drafted) | Post-mortem drafted from the timeline and channel history | low | stretch | https://betterstack.com/incident-management |
| MTTA/MTTR reporting | Segmented response-time reports with export | med | good | https://betterstack.com/incident-management |
| Incoming alert integrations | Accept alerts from Prometheus, Grafana, Datadog, CloudWatch, email and webhooks, and turn them into incidents | med | good (generic webhook/email in) | https://betterstack.com/docs/uptime/ |
| Outgoing PagerDuty / Splunk On-Call / email | Forward incidents to other paging tools | high | good | https://betterstack.com/docs/uptime/ |

### Error tracking

| Feature | What it does | Value | Fit | Source |
|---|---|---|---|---|
| Snooze with threshold | Snooze the next N (for example 1,000) occurrences, but still notify if the issue turns severe | high | good | https://betterstack.com/docs/errors/ |
| Customizable grouping | Edit the grouping rules through a per-app VRL transformation script | med | stretch (grouping has no migration path today) | https://betterstack.com/docs/errors/using-the-product/exception-grouping/ |
| Spike protection | Dynamic per-app cap on exception bursts, based on recent traffic. Excess is dropped before storage | high | good (also covers Outpost's missing rate limiting) | https://betterstack.com/docs/errors/using-the-product/spike-protection/ |
| Release analytics + markers | Per-release error trends. Releases drawn as markers on charts. Release API and sentry-cli releases | med | good | https://betterstack.com/docs/errors/using-the-product/releases/ |
| GitHub integration (git blame) | Links frames to repos and shows blame / authors of the failing line | med | good | https://betterstack.com/docs/errors/integrations/github/ |
| Linear / Jira ticket creation | Create a ticket pre-filled with error context | high | good | https://betterstack.com/docs/errors/ |
| Escalate error to on-call incident | Turn an issue into a paged incident | med | good | https://betterstack.com/docs/errors/ |
| Slack / Teams ack and resolve | Act on errors from chat buttons (Outpost's Teams card is notify-only) | med | stretch (needs an inbound bot endpoint) | https://betterstack.com/docs/errors/ |
| Error comments | Comment threads on issues, also exposed through the API | med | good | https://betterstack.com/docs/errors/ |
| "Copy AI prompt" per error | Ready-made prompt with the error's context for Claude Code, Cursor or Codex | med | good | https://betterstack.com/docs/errors/ |
| AI SRE: error to PR | Generates a GitHub/GitLab PR from the stack trace, logs and releases | low | poor (needs an external LLM and repo write access) | https://betterstack.com/changelog |
| JavaScript tag (no SDK) | Script-tag error capture for sites without a bundler | low | good | https://betterstack.com/docs/errors/ |
| Session replay / RUM | Browser replays and web-vitals events | med | poor (heavy blob storage) | https://betterstack.com/pricing |

### Telemetry, platform and API

| Feature | What it does | Value | Fit | Source |
|---|---|---|---|---|
| Dashboards with SQL/PromQL | Custom charts over logs, traces and metrics. Query variables. Dashboard JSON | med | stretch | https://betterstack.com/docs/logs/ |
| Log/metric alerts | Alert rules on query results | high | good | https://betterstack.com/docs/logs/ |
| Metrics ingestion | Prometheus scrape/push, metrics extracted from logs | med | stretch (Postgres volume) | https://betterstack.com/docs/logs/ |
| OTLP traces/metrics | OpenTelemetry ingestion beyond logs | med | good (traces) | https://betterstack.com/docs/logs/ |
| Ingest-time transformations (VRL) | Rewrite, redact or drop fields at ingest | med | stretch | https://betterstack.com/docs/logs/ |
| Public REST API + Terraform provider | Documented API for monitors, status pages, errors and on-call. Terraform for setup | med | good (OpenAPI first, Terraform later) | https://betterstack.com/docs/uptime/ |
| CLI | Command-line management tool | low | good | https://betterstack.com/docs/errors/ |
| MCP Events (push) | MCP server pushes new errors and incidents to agent clients | low | good (Outpost already has MCP) | https://betterstack.com/changelog |

## 3. Top 5 gaps to close

1. **Heartbeat / cron monitors**: Small teams run backups, queues and cron jobs that fail silently. One endpoint plus a scheduler check fits a single Postgres instance well, and this is the cheapest high-value uptime gap.
2. **Public status page (monitor-driven, with manual incident updates and maintenance posts)**: Self-hosters otherwise pay for a separate Statuspage-style tool, and Outpost already holds the uptime and incident data that would feed it.
3. **Richer monitor types and settings (keyword, SSL/domain expiry, TCP, headers/auth/timeout, maintenance windows, configurable confirmation)**: These are table stakes for uptime tools, and Outpost's single hard-coded HTTP probe falls short of even a free tier.
4. **Slack + email + PagerDuty alert channels, with incident acknowledge**: Small teams have no way to route an incident to the tool they already live in or to stop repeat alerts. Full on-call rotations are optional. Ack and forwarding are the core.
5. **Issue snooze-with-threshold and spike protection**: Both control noise and storage for a self-hoster. Spike protection also closes Outpost's known per-project rate-limiting gap, which protects a single Postgres instance from an error storm.

Honourable mentions: Linear/Jira ticket creation from an issue, and a
documented public REST API (OpenAPI).

## 4. Where Outpost is at parity or ahead

- **Deployment and ownership**: Outpost is self-hosted, AGPL, one container plus Postgres, with no usage metering. Better Stack is SaaS-only, with metered exceptions and GB. Outpost is ahead here for privacy- or cost-sensitive users.
- **Sentry SDK compatibility**: both accept Sentry SDKs, and both handle `sentry-cli` source maps (artifact bundles and Debug IDs in Outpost).
- **Logs ↔ traces ↔ errors correlation in one place**: comparable. Outpost has trace waterfalls, live log tail (SSE), and logs and events per trace.
- **AI/agent access**: Outpost has an in-process MCP server and an Agent API over issues, logs, traces, performance and uptime. Better Stack's MCP is broader (incidents, push events), but Outpost has the core.
- **Basic uptime**: HTTP probes, latency history, incidents with resolve, and Teams/webhook notifications. This covers the basics but not the depth above.
- **Scoped API tokens and revocable DSN keys**: comparable to Better Stack's team/API token model for a single-tenant install.

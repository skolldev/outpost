# Competitor: Honeybadger (researched 2026-12-05)

Baseline for Outpost: [outpost-baseline.md](outpost-baseline.md).

## 1. Positioning

Honeybadger is a hosted, multi-tenant SaaS (US and EU regions) that bundles
error tracking, uptime monitoring, cron/heartbeat check-ins, public status
pages, deploy tracking, and "Insights" (structured logs and events queried with
its own pipe language, BadgerQL, plus dashboards and threshold alarms) into one
product. It uses its own SDKs (Ruby, JS, PHP, Python, Elixir, Go, Java, Rust,
Cocoa, .NET, and others) rather than Sentry's, and has an OTLP integration in
beta. Pricing has three tiers. Developer is free (5K errors/mo, 1 uptime
monitor, 15-day error retention). Team is $26/mo (50K errors, unlimited users,
90 days). Business is $80/mo (180 days, unlimited teams, SSO/SAML, compliance).
Logging volume, monitors and status pages scale through a calculator.
Self-hosted or single-tenant deployments are only "ask us about"; there is no
published self-hosted product. It targets small and mid-size product teams,
historically Rails, Laravel and Phoenix shops, who want one cheap,
low-configuration tool instead of Sentry plus Pingdom plus Cronitor plus a
status-page vendor. ([plans](https://www.honeybadger.io/plans/),
[docs index](https://docs.honeybadger.io/))

## 2. Features Outpost is missing

Value is judged for Outpost's target user (self-hosting individuals and
small/medium teams). Fit is judged against single instance, Postgres-only, and
small-team scope.

| Feature | What it does | Value | Fit | Source |
|---|---|---|---|---|
| Cron / heartbeat check-ins | Jobs ping a URL (or email). Simple-interval or cron+timezone schedule, grace period, alert on missing check-in. Payload can carry exit code, duration and output (`hb run` wrapper) | high | good | https://docs.honeybadger.io/guides/check-ins/ |
| Public status pages | Hosted page listing chosen uptime checks and check-ins, with incidents (timestamped updates and severity), scheduled maintenance, retroactive incidents, logo/dark logo, custom CSS, embed widget | high | good | https://docs.honeybadger.io/guides/status-pages/ |
| Status page custom domain + subscribers | CNAME custom domain with auto TLS. Email subscriptions with double opt-in (up to 500). Optional password-protected private page | med | stretch (TLS issuance in-process; needs SMTP, which Outpost lacks) | https://docs.honeybadger.io/guides/status-pages/ |
| Uptime assertions: body/JSON/header | Pass/fail on body contains/excludes, a JMESPath expression on JSON, response header values, or an exact status code. Custom request headers and body | high | good | https://docs.honeybadger.io/guides/uptime/ |
| SSL certificate expiry checks | Validates the cert and sends daily warnings before expiry (`cert_will_expire` event) | high | good | https://docs.honeybadger.io/guides/uptime/ |
| Multi-region uptime with outage threshold | Checks from chosen global locations. Outage fires when N (default half) of locations fail | med | poor (single instance has one vantage point) | https://docs.honeybadger.io/guides/uptime/ |
| Deploy tracking | Record deploys (CLI `hb deploy`, API, GitHub Actions, Heroku, Netlify). Deploy page shows new errors, errors resolved by the deploy, "came back" regressions, commits and diff link | high | good | https://docs.honeybadger.io/guides/deployments/ |
| Resolve-on-deploy / pending resolution | Deploy auto-resolves open errors, or marks chosen errors "resolve on next deploy". A recurrence re-alerts (regression) | high | good | https://docs.honeybadger.io/guides/deployments/ |
| Error assignment | Assign an error to a project member. Searchable (`assignee:`) and can notify the assignee | high | good | https://docs.honeybadger.io/guides/errors/ |
| Comments with @mentions | Markdown comments on errors. @mention notifies by email and in-app | med | good | https://docs.honeybadger.io/guides/errors/ |
| Pause (snooze) notifications | Silence alerts for a time window or N occurrences while still recording. Per-user "unsubscribe" from one error | high | good | https://docs.honeybadger.io/guides/errors/ |
| Merge errors | Fold a "donor" error group into a "receiver" (batch up to 10K occurrences) to fix bad grouping | med | stretch (needs a grouping redirect; baseline notes grouping has no migration path) | https://docs.honeybadger.io/guides/errors/ |
| Batch actions on search results | Bulk resolve, ignore, assign, tag or merge every error matching a search | med | good | https://docs.honeybadger.io/guides/errors/ |
| Key:value error search language | `is:`, `assignee:`, `tag:`, `environment:`, `context.user.email:*@x.com`, `params.*`, `created.after:"24 hours ago"`, negation, wildcards | high | good (JSONB queries; watch index cost) | https://docs.honeybadger.io/guides/errors/search/ |
| Saved and pinned searches | Bookmark a search. Pin one as the project's default error view | med | good | https://docs.honeybadger.io/guides/errors/search/ |
| Error tags | Tags set from SDK or rules, searchable with `tag:` | med | good | https://docs.honeybadger.io/guides/errors/search/ |
| Project actions (automation rules) | Query-filtered rules that auto-assign, add tags, pause notifications or share publicly | med | good | https://docs.honeybadger.io/guides/projects/ |
| Rate escalation alerts | Extra notification when one error's rate passes a configured threshold (`rate_exceeded`) | high | good | https://docs.honeybadger.io/guides/integrations/ |
| Volume anomaly detection | Alert when total error volume departs from a learned hourly baseline (needs 48h history, 2h cooldown) | med | good (periodic job over hourly counts) | https://docs.honeybadger.io/guides/integrations/ |
| Wide alert channel catalog | Slack, email, SMS, mobile push, Discord, Google Chat, Mattermost, Zulip (incl. self-hosted), PagerDuty, OpsGenie, incident.io, Rootly, ilert, and others | high (Slack, email, Discord, PagerDuty) | good | https://docs.honeybadger.io/guides/integrations/ |
| Rich notification events | Alerts on resolved/unresolved, assigned, commented, deployed, uptime up/down, cert expiring, check-in missing/recovered, alarm alert/ok. Versioned webhook payload | high | good | https://docs.honeybadger.io/guides/integrations/payloads/v2/ |
| Personal alert preferences | Each user picks per project which events reach their own email/SMS/push. Per-environment notification toggles | med | good | https://docs.honeybadger.io/guides/user-settings/ |
| Daily / weekly digest emails | Digest emails summarising errors per project | med | good | https://docs.honeybadger.io/guides/user-settings/ |
| Issue tracker integrations | "Create issue" in GitHub, GitLab, Jira, Linear, Asana, ClickUp, Shortcut, and others. GitHub can set Priority, Team and date fields. `has:ticket` search | high | good | https://docs.honeybadger.io/guides/integrations/ |
| Source code links + open in local editor | Backtrace lines link to GitHub/Bitbucket via a Source URL template, or open in the user's local editor | high | good | https://docs.honeybadger.io/guides/projects/ |
| Context links / "View user" button | Context keys ending in `_url` (e.g. FullStory, LogRocket session) render as buttons. User URL template links to your admin | low | good | https://docs.honeybadger.io/guides/errors/ |
| Public read-only error links | Share a read-only error page with non-users. Can be disabled per project | low | good | https://docs.honeybadger.io/guides/projects/ |
| Error export | Copy/download as Markdown, or NDJSON of all occurrences | low | good | https://docs.honeybadger.io/guides/errors/ |
| User feedback form | SDK shows a "what happened?" dialog after an error. Replies attach to the error's comments | med | good (Sentry SDKs already send `feedback` envelopes) | https://docs.honeybadger.io/lib/javascript/errors/collecting-user-feedback/ |
| CSP violation reports | `report-uri` endpoint ingests Content-Security-Policy violations as errors | low | good | https://docs.honeybadger.io/guides/errors/ |
| Apple crash reporting | iOS/macOS/visionOS crashes with readable backtraces | low | stretch (needs dSYM symbolication) | https://www.honeybadger.io/changelog/ |
| Per-project error throttle | Caps errors accepted per minute per project to protect quota and the instance | high | good (already a known TODO) | https://docs.honeybadger.io/guides/projects/ |
| Per-project retention | Error retention in days set per project | med | good | https://docs.honeybadger.io/guides/projects/ |
| Query language over logs/events (BadgerQL) | Pipe language with `fields`, `filter`, `stats ... by`, `bin()` time series, 48 new functions in Sep 2026 (conditional aggregates, rates, histograms) | med | stretch (aggregation over Postgres log tables; scope creep) | https://docs.honeybadger.io/guides/insights/badgerql/ |
| Natural-language query translator | LLM turns plain English into a BadgerQL query | low | stretch (needs an LLM provider; conflicts with self-hosted/offline) | https://docs.honeybadger.io/guides/insights/ |
| Custom dashboards | Widget dashboards backed by queries, templates library, `${param}` placeholders, duplicate widget, YAML export/import, default time range | med | stretch | https://docs.honeybadger.io/guides/dashboards/ |
| Prebuilt framework dashboards (APM) | Ready dashboards for Rails, Sidekiq, Django, Celery, Laravel, Phoenix, Oban, Puma, etc., fed by SDK instrumentation | med | stretch (Outpost could ship fixed dashboards for span ops it already stores) | https://docs.honeybadger.io/guides/dashboards/ |
| Threshold alarms on queries | Query + interval + lag + comparison. ok/alarm/error states, history linking to results, routed per state to integrations | high | good (scheduled SQL over existing logs/spans) | https://docs.honeybadger.io/guides/insights/alarms/ |
| Host / system metrics | Agent ships CPU, memory and disk metrics into Insights | low | poor (metrics store out of scope) | https://docs.honeybadger.io/guides/insights/integrations/host-metrics/ |
| Log shippers | Ingest from Docker, journald, rsyslog, log files, CloudWatch, Heroku, Fly.io, Netlify | med | good (OTLP logs exists; a syslog/HTTP NDJSON endpoint would widen reach) | https://docs.honeybadger.io/guides/insights/ |
| Archive to S3-compatible storage | Streams events as gzip JSONL hourly to the user's own S3/R2/B2/GCS bucket for long-term retention | med | good (optional outbound export, no object store needed for operation) | https://docs.honeybadger.io/guides/insights/archive-destinations/ |
| Reports page | Bar charts of errors by location, class, day and affected user, plus uptime summary | low | good | https://docs.honeybadger.io/guides/reports/ |
| Teams + per-project permissions | Owner/Admin/Member roles, teams that own projects, per-project member access | med | good | https://docs.honeybadger.io/guides/user-management/ |
| SAML SSO with role/team mapping | Google Workspace/Okta/OneLogin SSO. IdP groups map to roles and teams. Restrict login sources | med | stretch (OIDC is the better fit for self-hosters) | https://docs.honeybadger.io/guides/user-management/ |
| Enforced MFA (TOTP) | Owners can require two-factor for all users | high | good | https://docs.honeybadger.io/guides/user-management/ |
| Public documented REST API v3 | Documented Data API with scoped tokens (scope, project, expiry) | med | good (tokens exist; API is undocumented) | https://docs.honeybadger.io/api/ |
| Terraform provider | Projects, uptime checks, check-ins, alarms and integrations as code (Nov 2026) | low | good (after a public API) | https://docs.honeybadger.io/tools/terraform/ |
| CLI | `hb` CLI for deploys, check-ins (`hb run`) and API access | med | good | https://docs.honeybadger.io/tools/cli/ |
| MCP write tools | Hosted MCP (OAuth, read-only or read-write) that can create/update dashboards, alarms and projects and run queries | low | good | https://docs.honeybadger.io/tools/mcp/ |
| Native mobile apps / SMS alerts | iOS/Android push and SMS alerts with Do Not Disturb bypass | low | poor | https://docs.honeybadger.io/guides/user-settings/ |

## 3. Top 5 gaps to close

1. **Cron / heartbeat check-ins.** They complete the uptime story at almost no
   infrastructure cost (an HTTP endpoint plus a scheduler that already runs for
   probes), and Sentry SDKs already send `check_in` envelopes that Outpost
   currently drops.
2. **Slack + email + Discord/PagerDuty alerts with richer events (regression,
   rate escalation, check-in missing, cert expiry).** Today only Teams and a
   generic webhook exist. Alert reach is the deciding factor for small teams,
   and Honeybadger treats a wide channel catalog as table stakes.
3. **Public status pages fed by uptime checks and check-ins, with incidents and
   maintenance.** This is a highly visible "all-in-one" feature small teams
   otherwise pay a separate vendor for. It reuses incident data Outpost already
   computes.
4. **Error workflow: assignment, comments, pause/snooze, plus deploy tracking
   with resolve-on-deploy and regression re-alerting.** This turns the issue
   list from a log into a triage queue. Deploy markers also give releases the
   meaning Outpost lacks.
5. **Uptime assertions (body/JSON/header/status) and SSL expiry warnings.**
   They are cheap to add to the existing probe, catch the common "200 OK but
   broken" and "cert expired" outages, and suit a single-vantage-point
   architecture.

Honourable mentions: a key:value issue search with saved searches,
GitHub/Linear "create issue", source code links, enforced MFA, and
per-project throttle.

## 4. Where Outpost is at parity or ahead

- **Sentry SDK compatibility.** Outpost ingests from the Sentry SDK ecosystem
  with no vendor lock-in, while Honeybadger requires its own SDKs.
- **Self-hosting and licensing.** Outpost is one container plus Postgres under
  AGPL with data on your own infrastructure. Honeybadger is SaaS-only, with
  self-hosting at "ask sales".
- **Distributed tracing.** Outpost has transactions, a span waterfall, trace
  search, a performance page, and errors and logs correlated to traces.
  Honeybadger only has dashboards built from SDK events and an OTel beta, with
  no trace waterfall documented.
- **Log/trace correlation and live tail.** Outpost's logs link to Trace/Span
  and support SSE live tail. Honeybadger offers query-based logs and no
  documented live tail.
- **Source maps.** Outpost supports `sentry-cli` artifact bundles and Debug IDs.
  Honeybadger supports source maps too, so this is parity.
- **MCP / agent access.** Outpost ships an in-process MCP server and an HTTP
  Agent API covering issues, logs, traces, transactions and uptime. Honeybadger
  has a hosted MCP whose uptime tools are still "in development". Outpost is at
  parity for reads and lacks Honeybadger's write tools.
- **Scoped API tokens.** Outpost has scopes, expiry and last-use, which matches
  Honeybadger's Oct 2026 API v3 tokens.
- **Basic uptime.** Both have HTTP probes, latency history and incidents.
  Honeybadger is ahead on assertions, SSL and regions.

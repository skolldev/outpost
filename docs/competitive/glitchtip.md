# Competitor: GlitchTip (researched 2026-12-05)

Version covered: GlitchTip 7.0 (released 2026-11-09), plus the 6.0/6.1/6.2
releases earlier in 2026. Baseline for Outpost: `outpost-baseline.md`.

Primary sources: the release posts at <https://glitchtip.com/blog>, the docs at
<https://glitchtip.com/documentation>, and the backend source at
<https://gitlab.com/glitchtip/glitchtip-backend> (`master`, read through the GitLab API).
Shorthand used in the table below:

- `GT7` = <https://glitchtip.com/blog/2026-11-09-glitchtip-7-0-release>
- `GT62` = <https://glitchtip.com/blog/2026-06-22-glitchtip-6-2-released>
- `GT61` = <https://glitchtip.com/blog/2026-03-23-glitchtip-6-1-released>
- `GT6` = <https://glitchtip.com/blog/2026-02-03-glitchtip-6-released>
- `INSTALL` = <https://glitchtip.com/documentation/install>
- `SRC/…` = `https://gitlab.com/glitchtip/glitchtip-backend/-/blob/master/…`

## 1. Positioning

GlitchTip is an MIT-licensed, Sentry-SDK-compatible error tracker from Burke
Software. It comes two ways. The hosted SaaS has US, EU and HIPAA regions: Free
covers 1k events/month, and paid tiers cost $15, $50 and $250/month for
100k–3M events, with throttled or on-demand overage
(<https://glitchtip.com/pricing>). Self-hosting is free, and for-profit users
are asked to buy support licenses ($5 per individual, or $15 per user per month for
enterprise). Its deployment model is now very close to Outpost's: one Django
container in "all-in-one" web+worker mode plus PostgreSQL 15+. Valkey/Redis is
optional, and Postgres can take over the cache, queue and sessions (`INSTALL`, `GT6`).
Optional add-ons cover the rest: S3/Azure/GCS file storage, a read replica, and
DuckDB+Parquet "cold storage" on a local volume or S3. The minimum footprint is
256–512 MB of RAM. Like Outpost, it targets small teams and cost-sensitive orgs
that want Sentry SDKs without Sentry's operational weight. Unlike Outpost, it
is **multi-tenant**: organizations, teams, and a four-level role model.

## 2. Features Outpost is missing

Value = how much it matters to Outpost's target user (small/medium
self-hosting team). Fit = how well it fits Outpost's constraints (single
instance, Postgres-only, small team).

| Feature | What it does | Value | Fit | Source |
|---|---|---|---|---|
| **Email alerts** | Alert recipients default to email for the project's team members | high | good | `SRC/apps/alerts/constants.py`, <https://glitchtip.com/documentation/error-tracking> |
| **Slack / Discord / Google Chat / Zulip / ntfy / Feishu / Mattermost recipients** | Typed webhook formatters per chat tool (Slack added in 7.0) | high | good | `SRC/apps/alerts/constants.py`, `GT7` |
| **Frequency-threshold alert rules** | "N events in M minutes" per project alert, not just "new issue" | high | good | `SRC/apps/alerts/models.py` |
| **Environment-scoped alerts** | An alert fires only for the listed environments (e.g. not staging) | high | good | `GT7` |
| **Test-alert button** | Sends a sample notification to check a recipient | med | good | `GT7` (lists "testing" project alerts); 6.0.x notes via <https://newreleases.io/project/gitlab/glitchtip/glitchtip-backend/release/v6.0.7> |
| **Per-user alert opt-in/out per project** | Each user can override default notification behaviour per project | med | good | `SRC/apps/projects/models.py` (`UserProjectAlert`) |
| **Issue assignment (user or team)** | Assigns an issue to an org member or a team | high | good | `SRC/apps/issue_events/models.py`, `GT62` |
| **Issue comments** | Threaded discussion notes on an issue | med | good | `SRC/apps/issue_events/models.py` (`Comment`), <https://glitchtip.com/blog> (3.1.0) |
| **Issue merge / unmerge** | Combines duplicate issues by moving their hashes; can be undone | high | good | <https://glitchtip.com/blog/2025-05-19-glitchtip-5-0-released> |
| **Resolve in (next) release** | Resolves an issue as fixed in a given release, or in the next one | high | good | `SRC/apps/issue_events/api/issues.py` (`inRelease`/`inNextRelease`), `GT61` |
| **Tag model + `key:value` / `has:` / `is:` search** | Stores tags per issue, filters issues by tag, with shlex-parsed queries | high | good | `SRC/apps/issue_events/services.py` |
| **Tag value distributions on an issue** | Breaks down an issue's events by browser, OS, release, etc. | high | good | `SRC/apps/issue_events/api/issues.py` (`_aggregate_tags`) |
| **Short-ID lookup** | Typing `BACKEND-1A` in search opens that issue directly | med | good | `GT7` |
| **Sort by priority / count / last-seen** | Several issue-list sort keys, including a priority score | med | good | `SRC/apps/issue_events/services.py` |
| **Public issue sharing** | Turns on an anonymous read-only link for one issue | low | good | `SRC/apps/issue_events/models.py` (`is_public`) |
| **User feedback (User Reports + embed widget)** | Ingests Sentry user feedback and serves the crash-report modal | med | good | `SRC/apps/issue_events/models.py` (`UserReport`), `SRC/apps/event_ingest/embed_api.py` |
| **CSP / security report ingest** | Stores browser CSP violation reports as issues of type `csp` | low | good | `SRC/apps/issue_events/constants.py`, <https://glitchtip.com/blog> (2022 CSP post) |
| **Minidump / native crash ingest** | Accepts minidumps and symbolicates them with uploaded PDBs and fat binaries | med | stretch | `GT61`, `GT7` |
| **ProGuard / Android deobfuscation** | Applies `sentry-cli upload-proguard` mappings to JVM frames | med | stretch | `GT7` |
| **Java source context, Swift threads** | Source lines for Java frames; threads interface for Swift traces | low | stretch | `GT61`, `GT6` |
| **Server-side PII scrubbing** | Per-project redaction at ingest by key name and value pattern (cards, PEM keys, opt-in email) | high | good | `SRC/apps/event_ingest/pii_scrubber.py`, `SRC/apps/projects/models.py` (`scrub_config`, `scrub_ip_addresses`) |
| **Per-project / per-DSN throttling** | Percent throttle per org or project, plus a per-key rate limit; returns 429 | high | good | <https://glitchtip.com/blog/2024-11-01-glitchtip-4-2-release>, `SRC/apps/projects/models.py` (`rate_limit_count`) |
| **Per-data-type retention** | Separate retention windows for events, transactions, logs, uptime, files and releases | med | good | `INSTALL`, `GT7` |
| **Cold storage / archive tier** | Moves old events and logs to Parquet (local disk or S3) and queries them with embedded DuckDB | med | stretch | `GT61`, <https://glitchtip.com/blog> (2026-04-20 DuckDB post) |
| **TCP port, SSL and heartbeat monitors** | Uptime checks for a raw port, certificate validity, and inbound heartbeat (cron-style) | high | good | `SRC/apps/uptime/constants.py`, <https://glitchtip.com/documentation/uptime-monitoring> |
| **Keyword / expected-body check, POST probes** | Marks the target down if the response body lacks the expected text; probes can use GET or POST | med | good | `SRC/apps/uptime/models.py` (`expected_body`), `SRC/apps/uptime/constants.py` |
| **Configurable interval, timeout, confirmation threshold** | Per-monitor tuning instead of a fixed 3-failure rule | med | good | `SRC/apps/uptime/models.py` |
| **Status pages (public or private)** | Groups monitors on a shareable status page | high | good | `SRC/apps/uptime/models.py` (`StatusPage`), `GT7` |
| **SSO: OIDC + GitHub/GitLab/Google/Microsoft/Okta/Gitea/Nextcloud** | Social and OIDC sign-in via allauth, with an SSO-only registration mode | high | good | `INSTALL`, <https://glitchtip.com/blog/2025-11-13-glitchtip-5-2-released> |
| **MFA: TOTP, WebAuthn/passkeys, recovery codes** | Second factor and passkey login | high | good | `SRC/glitchtip/settings.py` (`MFA_SUPPORTED_TYPES`) |
| **Teams + project membership** | Teams own projects; access and alerts are scoped by team | med | stretch | `SRC/apps/teams/`, `GT7` |
| **Four-level roles (Member/Admin/Manager/Owner)** | Finer RBAC, with config actions gated to Admin or higher | med | stretch | `GT7` |
| **Multiple organizations** | Several tenants on one install, with org creation restricted to superusers | low | poor | `INSTALL` |
| **Documented REST API (OpenAPI) + Sentry-API compatibility** | Public API docs; works with Sentry tooling such as the Grafana datasource and GitLab Error Tracking | high | good | <https://app.glitchtip.com/api/docs>, <https://glitchtip.com/documentation/integrations> |
| **Release commits + deploys** | Records commits and deploys per release; the issue view shows the first release's commits | med | good | `SRC/apps/releases/models.py`, `SRC/apps/issue_events/api/issues.py` |
| **Own MIT CLI (`glitchtip-cli`)** | Replaces the non-free sentry-cli for source maps and debug IDs | med | stretch | `GT61`, <https://glitchtip.com/documentation/cli> |
| **"Copy for AI" button** | Copies an issue to the clipboard as an LLM-ready prompt | low | good | `GT62` |
| **N+1 query detection (via DuckDB/MCP)** | Finds N+1 span patterns and release-to-release regressions | med | stretch | <https://glitchtip.com/documentation/performance> |
| **Prometheus `/metrics`** | Self-observability endpoint for the instance | med | good | `INSTALL` (`ENABLE_OBSERVABILITY_API`), `GT6` |
| **Org importer** | Imports an organization's users, teams, projects and DSN keys from another Sentry-API instance | low | good | `SRC/apps/importer/importer.py` |
| **Deployment extras** | Helm chart, Railway/PikaPods/Elest.io templates, `BASE_PATH` sub-path hosting, AWS RDS IAM auth, read replica | med | good | `INSTALL`, `GT61`, `GT7` |
| **Internationalization** | Translated UI | low | good | <https://glitchtip.com/blog> (2.0 i18n post) |

On the roadmap but not shipped: org-level SSO enforcement, OTLP traces and
spans, and on-demand billing for self-hosters (`GT7`, `GT62`).

## 3. Top 5 recommended gaps to close

1. **Email + Slack/Discord alert channels, with frequency and environment
   rules.** Most small teams expect alerts by email or Slack first. Outpost
   offers only Teams and a generic webhook, and a "new issue only" trigger is
   the most visible gap against GlitchTip.
2. **Issue tag model with `key:value` search and per-issue tag
   distributions.** This is the core triage tool (which browser, which
   release, which user). GlitchTip does it in plain Postgres tables, so it
   fits Outpost's architecture directly.
3. **Issue workflow: assignment, resolve-in-next-release (with regression
   reopen), merge/unmerge.** These turn Outpost from an error viewer into a
   triage tool, and each is a small, Postgres-only feature.
4. **OIDC SSO + MFA (TOTP/passkeys).** Self-hosters put these behind their
   existing identity provider. Both are low-cost with a standard library and
   routinely appear on adoption checklists.
5. **Uptime breadth: heartbeat/cron, SSL expiry, TCP, keyword checks, a
   per-monitor threshold, and a public status page.** Outpost already has the
   probe engine. Heartbeats cover the missing cron monitoring, and status
   pages are a high-visibility feature GlitchTip ships for free.

Runners-up: server-side PII scrubbing plus per-project/per-DSN rate limits
(both already in Outpost's TODO list), and a documented public API.

## 4. Where Outpost is at parity or ahead

- **Tracing UI:** Outpost has a full trace waterfall, trace search,
  streamed-span (v2) ingest, and events and logs correlated per trace.
  GlitchTip only gained a transaction span breakdown in 6.2, its span storage
  needs DuckDB to be enabled, and it has no trace waterfall or trace search
  in the UI.
- **Logs:** Both accept Sentry envelope logs and OTLP JSON logs. Outpost adds
  live tail (SSE), a brush timeline and trace/span correlation.
- **MCP/AI:** Both ship an in-process MCP server. Outpost's is on by default
  and also exposes an HTTP Agent API. GlitchTip's is opt-in, with similar
  issue, event, performance and log tools.
- **Source maps:** Both accept chunk upload, artifact bundles and Debug IDs
  through `sentry-cli`.
- **Deployment:** Both run as one container plus Postgres. Outpost needs no
  optional Valkey, DuckDB or object-store tier to reach its full feature set.
- **Ignore drops at ingest, users-affected, per-release counts, sparklines,
  dark mode, URL-shareable filters, in-app changelog:** at parity.
- **API tokens:** Outpost's scoped tokens with expiry and last-use match
  GlitchTip's scoped auth tokens. Outpost also has installation-level tokens.

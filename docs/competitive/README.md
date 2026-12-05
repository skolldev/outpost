# Competitive gap analysis (2026-12-05)

Ten competitors, each researched against [`outpost-baseline.md`](outpost-baseline.md)
(what Outpost has today). Per-competitor reports, each with a sourced
missing-features table rated for value and fit:

| Competitor | Kind | Report |
| --- | --- | --- |
| Sentry | The reference; SaaS + heavy self-host (FSL) | [sentry.md](sentry.md) |
| GlitchTip 7.0 | Sentry-SDK, self-host, MIT, 1 container + Postgres | [glitchtip.md](glitchtip.md) |
| Bugsink 2.7 | Sentry-SDK, self-host, errors only, PolyForm Shield | [bugsink.md](bugsink.md) |
| SigNoz | OTel APM on ClickHouse, open core | [signoz.md](signoz.md) |
| HyperDX / ClickStack | OTel on ClickHouse, MIT UI | [hyperdx-clickstack.md](hyperdx-clickstack.md) |
| PostHog Error Tracking | Product platform, cloud-first | [posthog.md](posthog.md) |
| Rollbar | SaaS error tracking | [rollbar.md](rollbar.md) |
| BugSnag (SmartBear Insight Hub) | SaaS, mobile/stability focus | [bugsnag.md](bugsnag.md) |
| Honeybadger | SaaS small-team all-in-one | [honeybadger.md](honeybadger.md) |
| Better Stack | SaaS uptime + status pages + on-call + errors | [betterstack.md](betterstack.md) |

## Consensus gaps, ranked

"Top-5 hits" = how many of the 10 reports put it in their top 5 recommended gaps.

| # | Gap | Top-5 hits | Fit | Notes |
| --- | --- | --- | --- | --- |
| 1 | **Alert channels and triggers.** Slack, email, Discord, PagerDuty/Opsgenie; triggers for regression, frequency ("N events / N users in M min"), spike/escalation, every-Nth occurrence, environment filters, test-send button | **10/10** | good | Every report. Email needs an SMTP subsystem first: Outpost has no mail at all (ADR-0041), and the same work unlocks emailed invites and self-service password reset. Today: Teams + webhook, new-Issue and Incident only. |
| 2 | **Release-aware Issue lifecycle.** Resolve in next/current/given release, auto-*regressed* with alert, snooze until time / N events / N users, assignment, comments, history, bulk actions | **8/10** | good | Pure Postgres state; Releases already auto-created at ingest. |
| 3 | **Tags + `key:value` search.** SDK tags plus derived ones (browser/OS/device from UA), negation/`has:`/`is:`, per-Issue value distributions, saved searches/views | **7/10** | good | JSONB + GIN. Unlocks saved-search alerts, MCP filtering, dashboards. Already the top roadmap item in `TODO.md`. |
| 4 | **Cron / heartbeat monitors.** Ping URL with period + grace, `/fail`, missed/failed/timeout alerts | **4/10** | good | Sentry SDKs already send `check_in` envelopes that Outpost drops. Reuses the uptime scheduler. |
| 5 | **Uptime depth + public status pages.** Keyword/JSON/header assertions, SSL/domain expiry, TCP, per-monitor interval/timeout/threshold (now fixed at 3), maintenance windows; status page with incidents and subscriptions | **3/10** (5 items) | good | Better Stack, Honeybadger, GlitchTip. Status pages reuse Incident data Outpost already computes. Multi-region checks: poor fit. |
| 6 | **Grouping control.** Honour SDK `fingerprint`, server-side fingerprint rules, merge/unmerge, strip IDs/IPs from messages | 3/10 (+ runner-up in Sentry) | good | Overlaps `TODO.md` P1 #5 (grouping migration path). |
| 7 | **Deploys, commits and issue-tracker links.** Deploy markers from CI, suspect deploy/commit, per-version "introduced / reactivated / resolved", source-code links on frames, create GitHub/Jira/Linear issue | 3/10 | good | Rollbar, PostHog, Honeybadger. |
| 8 | **Ingest protection.** Per-project/DSN rate limits (429), installation event cap, spike protection, inbound filters, count-based retention | 2/10 (+ runner-ups) | good | Already `TODO.md` P1 #6. Protects the single Postgres. |
| 9 | **SSO and MFA.** OIDC (Google/GitHub/Okta), SSO-only mode, TOTP/passkeys | 2/10 | good | Paywalled at SigNoz, ClickStack, BugSnag, Rollbar: free in AGPL is a differentiator. |
| 10 | **Release health.** Crash-free sessions/users per release from Sentry session envelopes | 1/10 (+ Sentry runner-up) | good | BugSnag's headline feature; daily rollup in Postgres. |

Single-competitor ideas worth noting: OTLP traces ingest (SigNoz; Outpost
already takes OTLP logs), N+1 / slow-query performance Issues from stored spans
(Sentry), log pattern clustering and "event deltas" on slow spans (HyperDX),
feature-flag correlation from SDK context (BugSnag), server-side PII scrubbing
(Sentry, GlitchTip), documented public REST API + OpenAPI (Bugsink), MCP write
actions (Honeybadger, BugSnag, Rollbar), sub-path hosting (Bugsink; Outpost
serves root only), small dashboard builder (HyperDX, SigNoz).

## Consensus poor fits

Rated poor fit for single-instance / Postgres-only by several reports: session
replay (blob volume), profiling, native crashes / minidumps, multi-region uptime
quorum, AI-generated fix PRs, phone/SMS paging, host metrics.

## Where Outpost already leads

- **Footprint.** One container + Postgres vs ~70 services (self-hosted Sentry),
  ClickHouse stacks (SigNoz, ClickStack, PostHog), or Kubernetes + KOTS (BugSnag).
  Only GlitchTip and Bugsink are comparably light.
- **Breadth for a light tool.** Logs with live tail and trace correlation, a
  full trace waterfall and trace search, and uptime monitoring. Bugsink and
  Rollbar have none of these, GlitchTip's tracing is thin, PostHog has no uptime.
- **Agent access.** In-process MCP server + Agent API on by default; self-hosted
  Sentry has no AI features, Bugsink has only Markdown export.
- **No metering, open licence.** AGPL vs FSL (Sentry), PolyForm Shield
  (Bugsink), open core with paywalled SSO/RBAC (SigNoz, ClickStack).

## Biggest threat

**GlitchTip 7.0**: same deployment shape (one container + Postgres), MIT,
Sentry SDKs, and ahead on alerts (9 channels), tags/search, Issue workflow,
SSO/MFA and uptime breadth. Outpost's edge over it is tracing, logs and agent
access. Gaps 1–3 above close most of that distance.

# Competitor: BugSnag / SmartBear Insight Hub (researched 2026-12-05)

## 1. Positioning

BugSnag is SmartBear's error and stability monitoring product. In January 2025
SmartBear folded it into **SmartBear Insight Hub**, together with OTel-based
performance monitoring and distributed tracing
([announcement](https://smartbear.com/news/news-releases/smartbear-delivers-full-stack-observability-insigh/),
[blog](https://smartbear.com/blog/introducing-insight-hub/)). Docs and pricing
still use the BugSnag name on docs.bugsnag.com and bugsnag.com. It is mainly
SaaS, priced by error events and performance spans. Free covers 1 user,
7.5K events and 1M spans with 7-day retention. Select and Preferred are tiered
by quota with 60-day retention, and Enterprise is custom
([pricing](https://www.bugsnag.com/pricing/)). The main features are split
across tiers. SAML is Select+. Feature flags, stability and on-premises are
Preferred+. Auto-assignment, redaction and the features dashboard are
Enterprise. **On-premise** runs on Kubernetes through Replicated KOTS, as a
single-node or HA cluster. The old "single machine" install is deprecated
([on-prem docs](https://docs.bugsnag.com/on-premise/)). The product is aimed
at mobile-first and full-stack product teams, from mid-size to enterprise,
who think in terms of release stability. Its strongest areas are mobile and
native SDKs (Android NDK/ANR, iOS app hangs, Unity, Flutter, React Native),
a stability score and its targets, and feature-flag correlation. It uses its
own notifier SDKs, not Sentry's.

## 2. Features Outpost is missing

Value = value to Outpost's target user (self-hosting individuals and
small/medium teams). Fit = fit with Outpost's constraints (single instance,
Postgres only, small team).

| Feature | What it does | Value | Fit | Source |
|---|---|---|---|---|
| Sessions + stability score | % of error-free users/sessions per day/release (unhandled errors = crashing session) | high | good | https://docs.bugsnag.com/product/stability/ |
| Stability targets (target / critical) | Per-project thresholds; green/yellow/red indicators on Stability Center and Releases dashboard | med | good | https://docs.bugsnag.com/product/stability/ |
| Stability summary digest | Daily/weekly email, optionally only when stability drops below target/critical | med | good | https://docs.bugsnag.com/product/email/ |
| Feature flags & experiments on events | Active flags/variants attached to each event; filter errors by flag/variant | high | good | https://docs.bugsnag.com/product/features-experiments/ |
| Features dashboard ("exclusive errors") | Lists errors seen *only* while a flag/variant was active, to find the flag that caused them | med | good | https://docs.bugsnag.com/product/features-experiments/ |
| Snooze with conditions | Hide an error until its conditions are met, then reopen it automatically | high | good | https://docs.bugsnag.com/product/error-status-and-actions/ |
| Fixed → regression reopen | A fixed error that recurs in a newer release reopens to the Inbox | high | good | https://docs.bugsnag.com/product/error-status-and-actions/ |
| Triage states ("For review", "Introduced today", "Issue created") | Inbox views for the workflow | med | good | https://docs.bugsnag.com/product/error-status-and-actions/ |
| Assignment + comments | Assign errors to collaborators; comment threads; notifications on comments and state changes | med | good | https://docs.bugsnag.com/product/email/ |
| Automatic error assignment rules | Ordered rules on stack-frame path/method globs or metadata that assign new errors (can sync from CODEOWNERS via API) | med | stretch | https://docs.bugsnag.com/product/automatic-error-assignment/ |
| Issue-tracker integration | Create a Jira (etc.) issue from an error with keyboard shortcut; sync; automations from saved filters | high | good | https://docs.bugsnag.com/product/integrations/ |
| Slack / email / PagerDuty notifications | Chat, email and on-call incident channels | high | good | https://docs.bugsnag.com/product/integrations/ |
| Rich alert triggers | Frequent error (N events or N users in a window), milestones (10/100/1000…), every occurrence, reopened, project-wide spike, new release, rate-limited/near-limit | high | good | https://docs.bugsnag.com/product/email/ |
| key:value search + custom filters | Search builder or `key:value` syntax with `:!` and `[empty]`; custom metadata promoted to filters; AND/OR in Advanced Search | high | stretch | https://docs.bugsnag.com/product/searching-dashboard/ |
| Saved, shared filtersets | Save the search bar state, share it with the team, set a project default; also drives notifications | med | good | https://docs.bugsnag.com/product/searching-dashboard/ |
| Pivot table (value distributions) | Per-error/timeline breakdown of values (browser, OS, version, metadata); click a value to filter | high | good | https://docs.bugsnag.com/product/pivot-table/ |
| Source control on releases | Repo + commit on each release; diff to previous release; stack frames link to code lines | med | good | https://docs.bugsnag.com/product/releases/ |
| Release annotations & "introduced in" | Timeline markers per release; filter errors by the release that introduced them | med | good | https://docs.bugsnag.com/product/releases/ |
| Build API / build-tool integrations | Register releases and builds from CI with source-control info | med | good | https://docs.bugsnag.com/product/releases/ |
| Android NDK / native crashes, ANR, OOM | Native signal and C++ exception capture, ANR and hang detection, OOM handler | med | poor | https://docs.bugsnag.com/platforms/android/ |
| C++ minidump ingest | Accept and process minidumps from native apps | low | poor | https://docs.bugsnag.com/platforms/cpp-minidump/support |
| ProGuard/R8 + NDK symbol upload | De-obfuscate JVM traces and symbolicate native frames for each release | med | stretch | https://docs.bugsnag.com/platforms/android/ |
| RUM: app starts, screen/page loads | Mobile/web real-user performance spans with duration trends and distributions | med | stretch | https://docs.bugsnag.com/performance/ |
| Web Vitals | Core Web Vitals monitoring for web apps | med | good | https://docs.bugsnag.com/performance/web-vitals/ |
| Network request grouping (incl. GraphQL) | Groups requests by endpoint, or by GraphQL operation type and name; reliability (failure-rate) view | med | good | https://docs.bugsnag.com/product/network-request-grouping/ |
| Performance score, targets, comparisons | Score per span group against targets; compare periods or releases | med | good | https://docs.bugsnag.com/performance/performance-score/ |
| Performance monitors (threshold alerts) | Real-time alerts when span metrics cross thresholds; performance summary emails | high | good | https://docs.bugsnag.com/performance/alerts-notifications/monitors/ |
| Span duration filter, trimmed mean | Min/max duration filters, latency sort, trimmed mean next to percentiles | low | good | https://docs.bugsnag.com/whats-new/ |
| System metrics | CPU, memory, rendering and disk I/O on Android/iOS | low | stretch | https://docs.bugsnag.com/performance/system-metrics/ |
| OpenTelemetry trace ingest | Accepts OTel-compliant spans for distributed tracing | med | good | https://docs.bugsnag.com/performance/open-telemetry/ |
| SAML SSO + SCIM-style provisioning | SAML on Select+, automatic user provisioning on Preferred+ | med | good | https://docs.bugsnag.com/product/single-sign-on/ |
| Roles & permissions / teams | Org/project roles; assigning to teams | med | good | https://docs.bugsnag.com/product/roles-and-permissions/ |
| Retroactive PII redaction rules | Dot-path rules (`user.`, `metaData.`, `breadcrumbs[*].`…) that also redact stored events | med | good | https://docs.bugsnag.com/product/sensitive-data-management/ |
| Event usage management / rate limits | Per-project quotas, rate limiting, near-limit notifications | med | good | https://docs.bugsnag.com/product/event-usage/ |
| Data forwarding | Send error data to analytics tools | low | good | https://docs.bugsnag.com/product/integrations/ |
| Public Data Access API | Documented REST API for errors and events (includes trace, session, device IDs) | med | good | https://docs.bugsnag.com/whats-new/ |
| MCP write actions + "Fix with MCP" | MCP tools to snooze errors and link Jira issues; "Fix with MCP" button sends an error to the IDE agent; OAuth login | med | good | https://smartbear.com/blog/make-your-debugging-workflow-smarter-faster-with-bugsnag-and-smartbear-mcp |
| Bulk actions incl. Slack/email commands | Act on many errors at once, from the UI, email replies or Slack workflow actions | low | good | https://docs.bugsnag.com/product/error-status-and-actions/ |

## 3. Top 5 recommended gaps to close

1. **Sessions + release health (stability score with targets).** This is
   BugSnag's main selling point. Sentry SDKs already send session envelopes,
   and a per-release daily rollup in Postgres fits Outpost's model, with
   target/critical thresholds added on top for little extra work.
2. **Regression detection plus snooze-with-conditions.** These turn
   resolved/ignored into a workflow you can trust: "fixed" reopens on a newer
   release, and snoozes lift themselves. Both are cheap state-machine checks
   at ingest.
3. **Rich alert triggers and Slack/email channels.** Frequency, user-count,
   reopened and spike triggers are how small teams find out about problems
   without watching dashboards. Outpost today has only "new Issue" and only
   Teams/webhook.
4. **key:value tag search with a pivot/distribution panel.** This is the main
   triage tool in BugSnag, and Postgres JSONB or a tag table handles it at
   single-instance scale. It also enables saved filtersets and filter-scoped
   alerts.
5. **Feature-flag correlation.** Sentry SDKs already send a `flags` context,
   so storing it per event and showing "errors exclusive to this flag/variant"
   is a cheap win that sets Outpost apart for teams doing gradual rollouts.

## 4. Where Outpost is at parity or ahead

- **Deployment weight:** Outpost is one container plus Postgres and AGPL. That
  compares with BugSnag On-premise on Kubernetes through Replicated KOTS,
  which needs a Preferred+ license and has deprecated its single-machine
  install.
- **Cost and retention:** No event or span quotas, and retention is set by the
  operator. BugSnag keeps 7 days on Free and 60 days on paid tiers unless you
  buy Enterprise.
- **SDK ecosystem:** Outpost accepts any Sentry SDK (envelopes, streamed spans,
  logs, attachments) and source maps through `sentry-cli`. BugSnag needs its
  own notifiers.
- **Logs:** Structured logs with live tail and trace correlation, plus OTLP
  logs. The BugSnag/Insight Hub docs have no log-management section.
- **Uptime monitoring:** Outpost has HTTP probes and incidents. BugSnag's docs
  show no uptime product.
- **MCP / agent API:** Built in and self-hosted, with read coverage of issues,
  logs, traces, performance and uptime. BugSnag's MCP is a separate SmartBear
  server that mostly covers errors. Outpost is behind only on write actions.
- **Parity:** Breadcrumbs, stack traces with JS source-map symbolication, issue
  grouping, users-affected counts, per-release issue counts, trace waterfalls,
  transaction-group statistics, environment filtering (≈ release stages),
  ignore-drops-at-ingest (≈ BugSnag "Discard"), and Microsoft Teams
  notifications.

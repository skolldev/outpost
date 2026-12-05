# Competitor: PostHog Error Tracking (researched 2026-12-05)

Baseline for Outpost: [outpost-baseline.md](outpost-baseline.md).

## 1. Positioning

PostHog is an all-in-one product platform. It covers product analytics, session
replay, feature flags, experiments, surveys, data warehouse, logs, tracing
(alpha) and LLM analytics. Error Tracking is one module in that suite, and it
draws much of its value from links to the other modules: every exception is an
ordinary `$exception` event tied to a person, a session replay, feature flag
values and the product-analytics funnel.

**Deployment:** mainly PostHog Cloud (US/EU). There is a self-hosted "hobby"
deployment, an MIT-licensed monorepo with a proprietary `ee/` directory plus a
separate `posthog-foss` repo. PostHog says that deployment is unsupported and
"provided without guarantee"
([disclaimer](https://posthog.com/docs/self-host/open-source/disclaimer.md)). It
is a multi-service stack (ClickHouse, Kafka, Redis, Postgres, object storage),
not a single container.

**Pricing:** usage-based. The first 100k exceptions per month are free. After
that it costs $0.000370 per exception, dropping to $0.000140 above 325k. Issues
are not billed, only `$exception` events
([pricing](https://posthog.com/docs/error-tracking/pricing.md)).

**Target user:** product engineers at startups and scale-ups who already use
PostHog for analytics and replay and want errors in the same place. It does not
target ops teams that need standalone self-hosting.

Its ingest uses PostHog's own SDKs, not the Sentry envelope protocol, although
it now consumes Sentry issues and user feedback as "inbox signals" for its AI
agents.

## 2. Features Outpost is missing

Fit is judged against Outpost's constraints: one instance, Postgres only, small
team, Sentry-SDK ingest.

| Feature | What it does | Value | Fit | Source |
|---|---|---|---|---|
| Issue assignment (users + roles/teams) | Manually assign an Issue to a person or a role, and filter by "Assigned to me" | high | good | https://posthog.com/docs/error-tracking/assigning-issues.md |
| Auto-assignment rules | Ordered, first-match rules on exception type/message/function/source/URL/flag/custom property assign new Issues automatically, with "Test against last 7 days" | med | good | https://posthog.com/docs/error-tracking/assigning-issues.md |
| Custom grouping rules (server-side) | Ordered ingest-time rules on stack-trace and exception properties override automatic fingerprinting, with a match-count preview before saving | high | good | https://posthog.com/docs/error-tracking/grouping-issues.md |
| Client-side fingerprint override | Honours an SDK-supplied fingerprint (`$exception_fingerprint`). Sentry's equivalent is `event.fingerprint`, which the Sentry SDKs already send | high | good | https://posthog.com/docs/error-tracking/fingerprints.md |
| Merge Issues | Merges selected Issues into a primary Issue, keeping all events and aggregated counts | high | good | https://posthog.com/docs/error-tracking/grouping-issues.md |
| Suppression rules with suggestion + preview | Suppressing an Issue offers a rule for similar messages and previews how many past exceptions it would have caught | med | good | https://posthog.com/changelog/2026.md (Oct 29 2026) |
| Pause exception ingestion per environment | A kill switch that stops and resumes ingest for one environment, for cost or noise control | med | good | https://posthog.com/changelog/2026.md (Oct 29 2026) |
| Spike detection + spike alerts | A rolling per-Issue baseline in 5-minute buckets emits a spike when a bucket exceeds a configurable multiplier, which can feed an alert | high | good | https://posthog.com/docs/error-tracking/spikes.md |
| Reopened-issue alerts (regression) | Sends an alert when a resolved Issue receives new events, not only for new Issues | high | good | https://posthog.com/docs/error-tracking/alerts.md |
| Filtered alert rules | Issue-created/reopened alerts are scoped by saved filters such as assignee or properties | med | good | https://posthog.com/docs/error-tracking/alerts.md |
| Slack and Discord alert destinations | Native Slack and Discord channels, alongside Teams and webhooks | high | good | https://posthog.com/docs/error-tracking/alerts.md |
| Trend / threshold alerts by email | Alerts on exception-volume value, increase or decrease from an insight, sent by email | med | good | https://posthog.com/docs/error-tracking/alerts.md |
| "Pending release" status (resolve in next release) | Marks an Issue as fixed in an upcoming release (status available via MCP) | med | good | https://posthog.com/docs/error-tracking/surfaces/mcp.md |
| Release metadata from Git/CI + "View commit" | The CLI records repo and commit SHA per release, and stack frames link to the exact file and line on GitHub/GitLab | high | good | https://posthog.com/docs/error-tracking/releases.md |
| Issue-tracker integrations | Create or link GitHub, GitLab, Linear and Jira issues from an error, via UI, API or MCP | high | good | https://posthog.com/docs/error-tracking/integrations.md |
| Error-tracking insights with release breakdowns | Built-in charts of exception volume broken down by release, plus a releases tab | med | good | https://posthog.com/changelog/2026.md (Sep 10 2026) |
| Key:value property search on exceptions | The Issue search bar combines exact property filters with free text, and exceptions inside an Issue can be filtered by property | high | good | https://posthog.com/docs/error-tracking/monitoring.md |
| Sort Issues by users / sessions / occurrences / first seen | Several impact-based sort orders on the Issue list | med | good | https://posthog.com/docs/error-tracking/monitoring.md |
| Severity rules | Rule-based severity assigned to Issues, manageable via MCP | low | good | https://posthog.com/changelog/2026.md (Sep 3 2026) |
| MCP write actions | MCP can change Issue status, create assignment and grouping rules, and link external tickets (Outpost's MCP is read-only) | med | good | https://posthog.com/docs/error-tracking/surfaces/mcp.md |
| Mobile/native symbolication | Android mappings, NDK tombstones with native frame symbolication, iOS dSYM, Flutter/Dart obfuscation, Go/Rust, Kotlin Multiplatform | med | stretch | https://posthog.com/docs/error-tracking/upload-source-maps.md |
| Fatal crash capture (OOM, RN fatal, iOS OOM) | Reports out-of-memory and fatal crashes on the next launch | low | stretch (needs native/minidump ingest) | https://posthog.com/changelog/2026.md (Oct 1-22 2026) |
| AI agents ("self-driving" scouts) | Scheduled agents find impactful issues, write impact and fix reports, open PRs and verify the fix worked | med | stretch (needs an external LLM) | https://posthog.com/learn/error-tracking/pocket-guide/self-driving.md |
| AI explain for log records | An LLM explains any log line | low | stretch | https://posthog.com/docs/logs |
| Log patterns (templating) | Groups similar log lines into templates with masked variables to show change over time | med | good | https://posthog.com/docs/logs |
| Log alerts | Alert rules on log queries | med | good | https://posthog.com/docs/logs |
| Saved log views | Persisted log queries and filter sets | med | good | https://posthog.com/docs/logs |
| OTLP traces ingest | Accepts general OpenTelemetry spans at `/i/v1/traces` (alpha) | med | good | https://posthog.com/docs/tracing/start-here.md |
| Session replay linked to Issues | Each Issue shows the user's replay, and exceptions can be filtered to those with a recording | high | poor (large blob storage; violates no-object-store ADR) | https://posthog.com/docs/error-tracking + https://posthog.com/changelog/2026.md (Oct 29) |
| Person profiles / product analytics on exceptions | Exceptions are events in the analytics model, so you can build funnels, trends and cohorts on errors | low | poor | https://posthog.com/docs/error-tracking/issues-and-exceptions.md |
| Feature-flag context on exceptions | Filter or auto-assign errors by active feature flag | med | stretch (only if the SDK sends flags as tags/context) | https://posthog.com/docs/error-tracking/assigning-issues.md |
| Surveys / user feedback | In-app surveys; Sentry user feedback ingested as signals | med | stretch (Sentry `feedback` envelope item is the natural route) | https://posthog.com/changelog/2026.md (Nov 19 2026) |
| External signal sources | Pulls alerts and errors from Datadog, New Relic, CloudWatch, Sentry and others into one AI inbox | low | poor | https://posthog.com/changelog/2026.md (Oct 22 / Nov 19 2026) |

## 3. Top 5 recommended gaps to close

1. **Custom grouping rules, SDK fingerprint override and Issue merge.**
   Grouping quality is the main complaint with any error tracker. Merge fixes
   existing duplicates and rules fix future ones. Both are plain Postgres work,
   and honouring Sentry's `fingerprint` field is nearly free.
2. **Regression (reopened) alerts and spike detection.** Today Outpost alerts
   only on new Issues. A per-Issue rolling baseline in 5-minute buckets is cheap
   to compute in Postgres, and it catches the incidents small teams care about
   most.
3. **Slack (and Discord) alert channels.** Slack is the default chat tool for
   Outpost's target small teams. Outpost already has a Teams adaptive card, so a
   Slack channel is a small, contained addition with high adoption value.
4. **Issue assignment, with optional ordered auto-assignment rules.** This is
   the minimum workflow for a team of more than one person. The rule engine can
   reuse the same matcher as the grouping rules.
5. **Release Git metadata with source-code links, plus GitHub/Linear/Jira issue
   creation.** Outpost already has `sentry-cli` releases and source maps. Adding
   repo and commit data turns each stack frame into a "View in GitHub" link and
   closes the loop from an error to a ticket.

Runners-up: key:value property search (it depends on a tag model), MCP write
actions, log patterns and log alerts, and per-environment ingest pause.

## 4. Where Outpost is at parity or ahead

- **Deployment simplicity.** Outpost is one container plus Postgres and is
  supported. PostHog self-host needs ClickHouse, Kafka and Redis, is
  unsupported, and its hobby tier is limited.
- **Sentry SDK compatibility.** Outpost ingests the Sentry envelope protocol
  directly, so there is no SDK swap. PostHog requires its own SDKs.
- **Tracing.** Outpost's transactions, span waterfall and performance page are
  production features. PostHog's general application tracing is still alpha.
- **Logs.** Outpost already has structured logs with attribute filters, a
  timeline brush, live tail over SSE, and trace/span correlation, which matches
  PostHog's core logs feature set.
- **Uptime monitoring.** Outpost has HTTP probes and incidents. PostHog has no
  uptime product.
- **MCP / Agent API.** Both have one. Outpost's covers logs, traces,
  performance and uptime as well as issues.
- **Ignore drops events at ingest.** This matches PostHog's suppression and
  reduces load, though PostHog adds rule suggestions.
- **Cost.** Outpost has no per-exception billing.
- **Already shared:** source-map symbolication with Debug IDs, breadcrumbs
  (PostHog calls them "steps"), users-affected counts, and per-release issue
  counts.

# Competitor: Rollbar (researched 2026-12-05)

Baseline for Outpost: [outpost-baseline.md](outpost-baseline.md).

## 1. Positioning

Rollbar is a SaaS-only error-monitoring product. It has no self-hosted or
on-prem edition, and only the custom Enterprise tier is open to negotiation.
It sells to product engineering teams of every size that want errors to drive
their workflow. Its strengths are grouping, deploy and version correlation,
noise control, and, more and more, AI agents that turn an error into a root-cause
write-up and a fix PR. Pricing is metered on occurrences, session replays and AI
credits. Free gives 5K occurrences, 1K replays and 30-day retention. Essentials
(90-day retention) and Advanced (180-day retention) have unpublished prices.
Advanced adds RQL and the Metrics API ("Rollbar Analyze"), Adaptive Alerts,
SCIM and Saved Views. Enterprise adds custom retention and enterprise security
controls. Rollbar uses its own SDKs and payload format rather than the Sentry
protocol. Its scope is narrower than Outpost's: no logs, distributed tracing or
uptime monitoring. Source: https://rollbar.com/pricing/

## 2. Features Outpost is missing

Value = how much Outpost's target user (individuals and small/medium teams self-hosting) would care. Fit = how well it suits Outpost's constraints (one instance, Postgres-only, small team).

| Feature | What it does | Value | Fit | Source |
|---|---|---|---|---|
| Custom fingerprinting rules | Per-project JSON rules (path + operators `eq/contains/regex_match/...`, `any/all/none` nesting) set the fingerprint and title, with `{{default_fingerprint}}` and payload templating. A toggle lets rules override SDK-sent fingerprints | high | good | https://docs.rollbar.com/docs/custom-grouping |
| Manual merge / unmerge of Items | Combine Issues by hand, including past occurrences. Unmerged groups are archived | high | stretch (Outpost has no grouping migration path yet) | https://rollbar.com/blog/error-noise-reduction-grouping-suggestions |
| Grouping suggestions | After a manual merge, proposes a fingerprint rule that would have grouped them | med | good (once rules + merge exist) | https://rollbar.com/blog/error-noise-reduction-grouping-suggestions |
| Key:value item search | Search on `exception_class:`, `file:`, `user_id:`, `email:`, `code_version:`, `request_url:`, `custom[key]:`, `traceframe_*`, `has:comments`, `has:issue`, with prefix, wildcard and exact matching | high | good (Postgres JSONB / GIN) | https://docs.rollbar.com/docs/searchable-fields |
| RQL (Rollbar Query Language) | SQL-like ad-hoc queries over occurrences and deploys: aggregates, GROUP BY, CSV export, shareable result URLs, async job API | med | stretch (a safe query layer over Postgres is doable; it needs a sandbox and cost limits) | https://docs.rollbar.com/docs/rql.md |
| NL-to-RQL AI assistant | Writes queries from plain English | low | stretch | https://docs.rollbar.com/docs/rql.md |
| Metrics API | Occurrence counts over time, bucketed and filtered, via the API | med | good | https://docs.rollbar.com/reference/post_api-1-metrics-occurrences.md |
| Deploy tracking | CI posts deploys (env, revision, user, status, comment). The Deploys page lists commits and undeployed commits. Deploys show in the item feed. Started deploys time out | high | good | https://docs.rollbar.com/docs/deploy-tracking.md |
| Suspect deploy | Flags the last deploy before an Item's first occurrence or reactivation | high | good | https://docs.rollbar.com/docs/deploy-tracking.md |
| Version detail page | Per code version: Items introduced, reactivated and resolved, plus commits since the previous version. Used for canary and rollback decisions | high | good (extends Outpost's existing per-release counts) | https://docs.rollbar.com/docs/versions.md |
| Resolve in version + reactivation | Resolving with a version stops old clients from reopening the Item. A recurrence in newer code reactivates it and sends a notification | high | good | https://docs.rollbar.com/docs/resolved-in-version.md |
| Resolve via commit message | `resolves rb#123` in a commit resolves the Item when the commit deploys | med | good (needs deploy + commit data) | https://docs.rollbar.com/docs/source-control.md |
| Auto-resolve | Resolve all active Items on deploy, or after N days inactive | med | good | https://docs.rollbar.com/docs/auto-resolve-old-items.md |
| Muted status | Hide an Item but keep counting it. Outpost's "ignored" drops events instead | low | good | https://docs.rollbar.com/docs/status-active-resolved-muted.md |
| Snooze | Pause notifications for 1d/1w/1m/3m or a custom period | med | good | https://docs.rollbar.com/docs/item-snooze.md |
| Assignment and comments on Items | Owner assignment and a team discussion thread, also exposed to agents via MCP | med | good | https://raw.githubusercontent.com/rollbar/rollbar-mcp-server/main/README.md |
| People tracking | Person pages: everyone affected by errors, each person's error history, Items per person. GDPR person-deletion API | med | good | https://docs.rollbar.com/docs/person-tracking.md |
| Person deletion API | Request erasure of one person's data and poll its status | med | good | https://docs.rollbar.com/reference/delete-a-person.md |
| Richer notification triggers | Every occurrence, 10^n-th occurrence, high occurrence rate (N in window), resolved, reopened, reactivated, deploy, daily summary. Filters on env, level, title, file, path (any JSON field, regex), unique IPs | high | good | https://docs.rollbar.com/docs/notifications.md |
| Adaptive alerts (anomaly detection) | Hourly baseline over 2 weeks per environment flags statistically significant error spikes. Tunable sensitivity and floor | med | good (hourly buckets in Postgres) | https://docs.rollbar.com/docs/adaptive-alerts.md |
| Email / Slack / PagerDuty / Opsgenie / VictorOps / Datadog channels | Ready-made alert destinations. Webhooks auto-shut off when failing | high | good | https://rollbar.com/pricing/ |
| Issue-tracker integration | Create or link Jira/GitHub/Trello/Asana/Pivotal issues manually or by rule. Status flows Rollbar to tracker (reopen/resolve) | high | good | https://docs.rollbar.com/docs/issue-tracking.md |
| Source-control links | Stack frames link to GitHub/GitLab/Bitbucket at the `code_version` SHA | high | good | https://docs.rollbar.com/docs/source-control.md |
| Service links | Templated per-project links (`{{payload.path}}`) from an Item to external tools | low | good | https://docs.rollbar.com/docs/service-links.md |
| Session replay | Browser rrweb-style replay attached to occurrences. Triggers: occurrence, navigation or direct. Sampling, pre/post windows, masking | med | stretch (blob volume in Postgres, no Sentry-replay ingest yet) | https://docs.rollbar.com/docs/session-replay.md |
| AI root-cause analysis | Correlates occurrences across projects (propagation/session IDs) with the repo at the occurrence's commit and writes cause + fix | med | stretch (needs LLM key + repo access; Outpost's MCP already lets the user's own agent do this) | https://docs.rollbar.com/docs/root-cause-analysis.md |
| Resolve agent (fix PRs) | Sandboxed agent writes the fix, runs tests and linters, and opens a GitHub PR | low | poor (sandboxed code execution is outside a single small container) | https://docs.rollbar.com/docs/root-cause-analysis.md |
| Agent automation rules | On first matching occurrence (env + level), run RCA and/or open a fix PR automatically, with notifications | low | stretch | https://docs.rollbar.com/docs/agent-automation.md |
| MCP: comment back / replays / deploys | Rollbar's MCP exposes deploys, replays and comments and can write comments. Outpost's MCP is read-only | med | good (once comments/deploys exist) | https://docs.rollbar.com/docs/mcp-server-setup |
| Per-token rate limits | User-set limit per DSN-equivalent token (1 min to 30 days). Excess gets 429, isn't billed, and creates a "System Message" Item you can alert on | high | good (matches TODO gap) | https://docs.rollbar.com/docs/rate-limits.md |
| Teams + per-project access | Teams assigned to projects, with access levels Standard / Light / View | med | good | https://docs.rollbar.com/docs/users-teams-accounts.md |
| SSO (Google/GitHub, SAML, OIDC) + SCIM | Federated login and user/team provisioning | med | good (OIDC); stretch (SAML/SCIM) | https://docs.rollbar.com/docs/saml.md |
| Two-factor authentication | TOTP 2FA for user accounts | med | good | https://docs.rollbar.com/docs/two-factor-authentication.md |
| Audit log | UI actions with user, IP, timestamp, metadata | med | good | https://docs.rollbar.com/docs/enterprise-security-controls.md |
| Enterprise security controls | IP safelist, session max/idle timeout, login lockout, password policy, access hours, admin session revocation | low | good | https://docs.rollbar.com/docs/enterprise-security-controls.md |
| Saved views | Per-user named filter sets on the Item list | med | good | https://docs.rollbar.com/docs/saved-views.md |
| Account dashboard | Cards for occurrences (top projects vs previous period), projects, integrations, teams and users | low | good | https://docs.rollbar.com/docs/dashboard.md |
| Public REST API + Terraform | Documented API for items, deploys, versions, notification rules, teams and rate limits. Rules can be managed via Terraform | med | good | https://docs.rollbar.com/docs/notifications.md |
| Versions API for decision support | Query Items per code version from CI to gate rollouts | med | good | https://docs.rollbar.com/docs/decision-support-with-versions-api.md |

Skipped because Outpost already has them: fingerprint grouping, stack traces,
breadcrumbs (Rollbar calls these "telemetry", https://docs.rollbar.com/docs/telemetry.md),
JS source maps, a Releases list, webhooks, a Teams channel, API tokens, and an
MCP server.

## 3. Top 5 recommended gaps to close

1. **Deploys + suspect deploy + version detail page.** Rollbar's whole workflow
   rests on these, and they build on the Releases Outpost already creates at
   ingest: one CI POST unlocks per-version introduced/reactivated/resolved
   counts and "which deploy broke it".
2. **Resolve-in-version with reactivation (plus snooze).** Outpost currently
   resolves without any memory of the version. Reactivation on newer code is
   the minimum for "resolved" to mean something, and it is cheap in Postgres.
3. **Custom fingerprinting rules (then merge/unmerge).** Grouping quality is
   the top complaint in error trackers. Rollbar's ordered JSON rules with
   `{{default_fingerprint}}` templating are small, declarative, and run at
   ingest in Outpost's existing pipeline.
4. **Key:value Issue search over payload fields.** `exception_class:`, `user_id:`,
   `request_url:`, `custom[key]:` covers most of what small teams would use RQL
   for, without building a query language, and maps onto JSONB indexes.
5. **Richer alert triggers and channels (reactivated, high-rate, 10^n, Slack,
   email, PagerDuty).** Outpost alerts only on new Issues via Teams and webhook.
   Rate-based and reactivation triggers to Slack/email are what make a tracker
   usable day to day. Adaptive alerts can follow later.

Honourable mentions: per-DSN rate limits (already in TODO.md), issue-tracker
linking (GitHub/Jira), and source-control frame links.

## 4. Where Outpost is at parity or ahead

- **Ahead in scope:** structured logs with live tail, distributed tracing with
  waterfall and trace search, transaction performance stats, and uptime
  monitoring with incidents. Rollbar has none of these.
- **Ahead on deployment and licensing:** self-hosted, AGPL, one container +
  Postgres, with no metering or quota and retention set by the operator. Rollbar
  is SaaS-only, metered, and capped at 180-day retention below Enterprise.
- **Ahead on SDK ecosystem:** it ingests the Sentry protocol, so it works with
  every Sentry SDK and `sentry-cli` source-map upload. Rollbar needs its own SDKs.
- **Parity on AI access:** Outpost's in-process MCP server and Agent API (issues,
  events, logs, traces, performance, uptime) match Rollbar's alpha MCP server
  on read access and cover more data types. Rollbar is ahead only on write-back
  (comments) and its hosted RCA/Resolve agents.
- **Parity:** fingerprint grouping, breadcrumbs (= telemetry), users-affected
  counts, per-release issue counts, scoped API tokens, generic webhooks, and
  shareable filtered URLs.

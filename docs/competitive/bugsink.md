# Bugsink: competitive gap analysis (2026-12-05)

Outpost reference: `docs/competitive/outpost-baseline.md`. Earlier code-level
comparison: `TODO.md` (2026-07-29). Bugsink state as of 2.7.1 (26 Nov 2026) plus
unreleased `main`.

## 1. Positioning

Bugsink is a Sentry-SDK-compatible **error tracker only**: no logs, tracing,
or uptime. It is a Django app that runs as a single process with SQLite by
default, or MySQL/PostgreSQL. You can run it yourself (Docker, Compose,
virtualenv) or use a managed EU-hosted SaaS. Self-hosting is free, with
unlimited users and every feature. The managed plans run from free (15K
events, one user) to €16/mo for 75K events, up to €1,288/mo for 50M events.
Paid support costs €15 per user per month. The licence is **PolyForm Shield
1.0.0**, which is source-available but not OSI open source: you may not offer a
competing product. Bugsink targets cost-conscious small and mid-size dev teams,
often EU teams with data-residency needs, who want "Sentry, minus the
operational weight". That is Outpost's audience exactly, but limited to errors.
Sources: https://www.bugsink.com/,
https://raw.githubusercontent.com/bugsink/bugsink/main/LICENSE

## 2. Features Outpost is missing

Value is to Outpost's target user. Fit is against Outpost's constraints:
single instance, PostgreSQL only, small teams.

| Feature | What it does | Value | Fit | Source |
|---|---|---|---|---|
| Tag model + `key:value` search | SDK tags plus deduced tags (browser, OS, device, handled), filterable with a `key:value` and free-text query language | high | good | https://bugsink.com/docs/deduced-tags, https://www.bugsink.com/blog/introducing-search/ |
| Per-issue tag value distributions | Shows the breakdown of tag values per issue (and via the API: tag counts per issue) | high | good | https://github.com/bugsink/bugsink/blob/main/CHANGELOG.md (2.6.2) |
| Search by request URL | `url:` search qualifier | med | good | CHANGELOG (2.6.0) |
| Mute with unmute conditions | Snooze an issue until a time passes or a volume threshold is crossed ("wake me if >N/hour"); unmuting triggers an alert | high | good | https://bugsink.com/docs/alerts/ |
| Resolve in next / latest / current release | Resolution tied to a release, with semver ordering (date ordering for non-semver names) | high | good | https://bugsink.com/docs/releases/ |
| Regression detection + alert | An event on a resolved issue, in that release or a later one, reopens it and alerts | high | good | https://bugsink.com/docs/alerts/, https://bugsink.com/docs/releases/ |
| Manual reopen of resolved issues | Reopen from the UI or API | low | good | CHANGELOG (2.4.0) |
| Issue history / audit trail + comments | Per-issue timeline of state changes ("turning points") with user comments, exposed in the API with pagination | med | good | https://bugsink.com/docs/api/, CHANGELOG (2.6.2) |
| Bulk issue actions | Resolve, mute or delete many issues from the project and global lists | med | good | CHANGELOG (2.5.0) |
| Sort issues by lifetime event count | An extra sort key in the issue lists and API | low | good | CHANGELOG (2.5.0) |
| Issue / project deletion | Hard-delete an issue or a whole project with its data | med | good | CHANGELOG (1.7.x) |
| Email alerts with per-user subscriptions | Each user opts in per project; settings inherit project, then team, then user | high | good | https://bugsink.com/docs/alerts/ |
| Slack alerts | Native Slack channel | high | good | https://bugsink.com/docs/alerts-slack/ |
| Discord / Mattermost / Telegram / Google Chat alerts | Native chat backends beyond Teams and a generic webhook | med | good | https://bugsink.com/docs/alerts/ (integration list) |
| Test-message button for alert channels | Sends a test alert from settings or the API | med | good | CHANGELOG (2.7.0) |
| Outbound webhook destination policy | Allow/deny lists for alert targets; blocks non-global (internal) IPs by default (SSRF guard) | med | good | CHANGELOG (2.1.0) |
| Grouping that normalises variable values | Strips IDs, IPs and similar values from messages before fingerprinting; existing projects get a 30-day opt-in transition | high | good | CHANGELOG (2.5.0), TODO.md #5 |
| Per-project ingest rate limits (429) | 5-minute and hourly windows, set per project | med | good | https://bugsink.com/docs/ingestion-rate-limits-and-retention/ |
| Installation monthly event cap + quota warnings | Caps ingest site-wide and warns separately at installation and project level | med | good | CHANGELOG (2.0.8, 2.0.13) |
| Relevance-based retention | Caps events per project (default 20% of the max per project) and evicts by an irrelevance score (age × redundancy), so rare issues are kept for longer | med | good | https://bugsink.com/docs/ingestion-rate-limits-and-retention/ |
| Stored-file caps | Count and byte limits for uploaded files (source maps, debug files) | low | good | CHANGELOG (2.1.2) |
| Teams + per-project membership | Teams own projects; per-project admins and members; teams can be joinable, discoverable or hidden; can be turned off with `SINGLE_TEAM` | med | stretch | https://bugsink.com/docs/teams/, https://bugsink.com/docs/permissions/ |
| Documented public REST API + OpenAPI | Versioned "canonical" API (teams, projects, releases, issues, events, comments, messaging services) with Swagger UI per install | high | good | https://bugsink.com/docs/api/ |
| Token capabilities + project-bound / service tokens | Fine-grained capabilities (`issues:triage`, `releases:create`, ...); tokens limited to one project; service tokens not tied to a user | med | good | https://bugsink.com/docs/api/ |
| Markdown export of issue / stacktrace | `Accept: text/markdown` on stacktraces; `/issues/issue/<id>/md/` download, for LLMs and pasting into tickets | med | good | https://bugsink.com/docs/api/ |
| Event lookup by SDK event ID | URL / API that resolves an SDK-reported `event_id` to the event page | med | good | CHANGELOG (2.0.9, 2.6.2) |
| CSP violation reports | `/security/` endpoint; reports grouped into issues | med | good | CHANGELOG (2.3.0) |
| Minidumps + native symbolication | Crashpad minidump ingest, debug-file upload, Cocoa symbolication (on by default as of `main`) | low–med | stretch | https://bugsink.com/docs/minidumps/, CHANGELOG (Unreleased) |
| Thread-based stacktraces for message/log events | Renders `threads` stack traces when an event has no exception | med | good | CHANGELOG (2.5.1) |
| Column numbers in stack frames | Shows `colno` next to line numbers | low | good | CHANGELOG (2.5.0) |
| Object storage for uploaded files | S3-style backend for source maps and debug files (`OBJECT_STORAGES`) | low | poor (ADR: Postgres only) | CHANGELOG (2.1.0) |
| Subpath hosting | Serve under `/bugsink/` behind a shared reverse proxy | med | good (verify Outpost status) | CHANGELOG (2.0.0) |
| Proxy-header settings | `USE_X_FORWARDED_HOST` / `_FOR` toggles for running behind a proxy | low | good (verify Outpost status) | https://bugsink.com/docs/proxy-headers/ |
| Housekeeping CLI | `vacuum*`, delete-oldest-until-under-cap, `modelcounts`, set-password-link generation | low | good | CHANGELOG (2.0.12, 2.1.0, 2.5.0) |
| Ingestion troubleshooting page | Documents why an SDK isn't reporting and how to check ingest/digest | med | good | https://bugsink.com/docs/troubleshooting-ingestion-digestion/ |
| Raw envelope capture (`KEEP_ENVELOPES`) | Stores incoming envelopes, including rejected ones, for debugging | low | good | TODO.md #10 |
| Event schema validation | none/warn/strict validation against the Sentry event schema | low | good | TODO.md #11 |
| Upgrade notices to superusers | Dismissable installation messages delivered via phonehome | low | stretch | CHANGELOG (2.6.3) |
| UI internationalisation | i18n framework plus a Chinese translation | low | stretch | CHANGELOG (2.0.0) |
| In-app SDK setup guides | Per-platform instructions (JS, Python, Java, .NET, Go, Rust, PHP, native) | med | good | https://bugsink.com/docs/platforms/ |

### Status of the TODO.md (2026-07) items

Item numbers below refer to the July version of `TODO.md`. It has since been
pruned and renumbered: old #3, #5, #6, #7, #10, #11 and #12 are now #1–#7.

- **Landed on main:** #1 duplicate `event_id` (#110), #4 shutdown drain
  (#112), #8 spool to disk with orphan reaper (#114, #121), #9 DSN echo on auth
  failure (#113), #2 gzip-bomb cap (the wire-byte limit is now enforced while
  spooling, before key validation).
- **Still open:** #3 allocation copies, #5 grouping
  migration (Bugsink has since shipped the variable-normalising grouping on top
  of that mechanism), #6 per-project rate limits, #7 attachments in JSONB,
  #10 envelope capture, #11 validation, #12 client reports. The roadmap items
  (tags, mute/resolve-by-release, retention, public API, minidumps/CSP,
  Markdown export) are all still gaps, and Bugsink has widened most of them
  since July.
- **Missed by TODO.md or shipped since:** per-user email alerts with
  inheritance, the five extra chat backends and test-message button,
  outbound-webhook SSRF policy, scoped/project-bound/service tokens (2.6.0),
  bulk actions, issue history API, `url:` search, thread stacktraces, teams
  and per-project membership, and lookup by event ID.

## 3. Top 5 gaps to close

1. **Tag model with `key:value` search and per-issue distributions.** It is
   the biggest triage gap. It works well in Postgres (jsonb/GIN or a tag
   table), and the MCP and Agent API tools gain from it straight away.
2. **Issue lifecycle: mute with unmute conditions, resolve-in-release,
   regression detection.** Without regressions a resolved issue silently
   recurs. Outpost already auto-creates releases, so this costs little.
3. **Email and Slack alerts, plus new-issue, regression and unmute triggers
   with a test button.** For small teams, Teams plus a webhook is the most
   likely reason to choose Bugsink. Outpost has no SMTP yet, so email means
   building mail configuration first; it would also enable emailed invites and
   self-service password reset (ADR-0041).
4. **A documented public REST API with OpenAPI and project-scoped
   capability tokens.** Outpost already has the scoped tokens and the Agent
   API. Publishing a stable, versioned surface unlocks CI release and
   resolution scripts and third-party tools.
5. **Per-project rate limits and an installation event cap, with a smarter
   retention policy than one time window.** On a single Postgres instance,
   one noisy project can fill the database. Bugsink's count cap plus
   irrelevance eviction keeps rare issues and bounds disk use.

Runners-up: variable-normalising grouping (blocked on the TODO #5 migration
path), Markdown issue export (small, and useful for agents), CSP endpoint,
bulk actions.

## 4. Where Outpost is at parity or ahead

- **Ahead:** structured logs with live tail, OTLP logs ingest, distributed
  tracing (waterfall, streamed spans v2, transaction performance stats), trace
  search, and uptime monitoring with incidents. Bugsink has none of these.
- **Ahead:** an in-process MCP server and HTTP Agent API with issue, log,
  trace and uptime tools. Bugsink only offers Markdown renderings and says
  plainly that it has no agent interface.
- **Ahead:** licence. AGPL is OSI open source; PolyForm Shield is
  source-available with a non-compete clause.
- **Parity:** Sentry envelope ingest, source maps via `sentry-cli` (chunk
  upload, artifact bundles, Debug IDs), auto-created releases, Microsoft Teams
  and generic webhook alerts, invitations and password recovery (Outpost: admin-minted links, no email), personal
  and installation tokens with scopes and expiry, sparklines, light and dark
  themes, a cross-project issue view through the global project filter,
  single-container deployment.

# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Developers on small teams who ship an application and also run its observability
themselves. They open Outpost for two jobs: routine triage of new and recurring
errors, and chasing a live incident from an Issue to the Logs, Trace and Release
behind it. They know Sentry SDKs and their own stack; they do not want to operate
an observability platform.

Coding agents are a secondary consumer of the same data, through the MCP endpoint
and the Agent API with a read-only API Token. Admins of an Installation manage
Projects, Outpost Users, API Tokens, notification channels and retention.

## Product Purpose

Outpost is self-hosted error tracking and observability that speaks the Sentry SDK
protocol. It receives errors, transactions, spans and log records, groups errors
into Issues, symbolicates stack traces from uploaded source maps, and adds uptime
monitoring with Incidents. Success means a small team gets the debugging value of
Sentry without running Sentry's infrastructure.

## Positioning

- **Simple to operate.** One container next to one PostgreSQL database; no Kafka,
  Redis, ClickHouse or object store. Built for individuals and small teams.
- **Breadth in one place.** Issues, Logs, Traces, Performance, Releases and Uptime
  live in one product and link to each other, which errors-only self-hosted tools
  (GlitchTip, Bugsink) do not offer.
- **Agent-native.** Every telemetry read a person can do, a coding agent can do
  through MCP or plain HTTP.

## Operating Context

- Instrumentation is existing Sentry SDK configuration with the DSN swapped, or an
  OpenTelemetry exporter for logs and traces. `sentry-cli` uploads source maps.
- Project, Environment and time-range filters live in the URL, so any view is a
  shareable link; page filters do not cross sections (ADR-0032).
- Notifications go to Microsoft Teams or a generic JSON webhook for new Issues and
  Incidents.
- Light and dark themes, following the system setting by default.
- Vocabulary is fixed by `CONTEXT.md` (Installation, Project, Environment Name,
  Release, Issue, Project Key, API Token, Scope, Outpost User…). UI copy uses those
  terms and avoids the listed alternatives.

## Capabilities and Constraints

- Sentry Compatibility covers SDK ingest and `sentry-cli` uploads only. Not a
  drop-in Sentry replacement: no session replay, profiling, cron monitoring, code
  owners or issue-tracker integration.
- Single instance, single tenant: everyone on an Installation sees every Project.
  Ingest is best-effort; telemetry can be lost on crash or deploy.
- Roles are Admin and Member. API Tokens are Personal or Installation tokens with
  Scopes and optional expiry.
- Licensed AGPL-3.0. Not affiliated with Sentry.
- Known gaps under consideration are tracked in `docs/competitive/README.md`
  (alert triggers, release-aware Issue lifecycle, tag search, cron monitors, status
  pages); none are product commitments yet.

## Brand Commitments

- Name: **Outpost**. Tagline in the README: "Error tracking you can actually host."
  Site: getoutpost.dev.
- Logo: `docs/images/logo.png`.
- Voice for release notes and UI copy follows `CODING_STANDARDS.md`: plain, short,
  present tense, the changed thing as subject, no marketing language.

## Evidence on Hand

- Product screenshots: `docs/images/screens/issues-{light,dark}.webp`.
- Measured ingest throughput (July and October 2026 local benchmarks, README):
  ≥1,600 errors/s, ≥1,600 transactions/s, ≥32,000 log records/s on a 14-core laptop.
  Always state the hardware caveat alongside them.
- Realistic demo data from `demo/seed/seed.py` (a fictional company; not product
  content).
- No customer testimonials, logos, case studies, user counts or press exist. Do not
  invent them.

## Product Principles

1. **Operational weight is a feature cost.** Nothing in the product should require
   another service to run or another concept to learn without a strong reason.
2. **Every signal leads to the next.** An Issue reaches its Trace, Logs and Release;
   a Log reaches its Trace. Dead ends in an investigation are defects.
3. **The URL is the state.** Whatever someone is looking at can be shared as a link.
4. **Report what was received, never infer it** (ADR-0014). Show telemetry as it
   arrived; label estimates and gaps rather than smoothing them over.
5. **People and agents read the same truth.** Anything visible in the UI should be
   reachable through the Agent API, with the same vocabulary.

## Accessibility & Inclusion

WCAG 2.2 AA is required: contrast, focus visibility, labelling and keyboard access.
Beyond AA, keyboard-first operation of triage and navigation is a product goal:
moving through Issue lists, opening detail, switching sections and changing filters
should all work without a pointer. Every colour token has a dark-theme twin
(enforced by `pnpm lint`).

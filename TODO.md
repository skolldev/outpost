# TODO

Open findings from a code-level comparison against
[Bugsink](https://github.com/bugsink/bugsink) (2026-07-29), re-verified
against `main` on 2026-12-05. Items that have since been fixed are removed:
duplicate `event_id` counters, the gzip-bomb size cap, the graceful-shutdown
drain, disk spooling of envelopes, and DSN echo on auth failure.

For product-level feature gaps against ten competitors, see
[`docs/competitive/README.md`](docs/competitive/README.md).

**Reading this as a ticket source.** Each item carries a **Readiness** line
mapping to `docs/agents/triage-labels.md`. Item 2 is PRD-shaped, not a single
issue. The **Roadmap** section at the bottom is explicitly **not** for filing —
those are product decisions that would sit open forever as issues.

P1–P2 here is a severity axis; the tracker's labels are a readiness axis. They
are orthogonal, so both are stated per item.

---

## P1 — architectural debt that gets more expensive with every install

### 1. Ingest still copies every event several times

**Readiness:** `ready-for-human` (perf refactor, wants judgement on where to stop)

Spooling removed the in-heap raw body, but per error event `ErrorPipeline`
still does a full-tree `deepCopy()` of the event and a second one on the
attachment path, and `EventStore` binds the JSONB column through a JSON
`String`. `TransactionPipeline` and `StreamedSpanPipeline` deep-copy too.

- `server/src/main/java/dev/outpost/pipeline/ErrorPipeline.java` (`deepCopy()` ×2)
- `server/src/main/java/dev/outpost/pipeline/EventStore.java` (`writeValueAsString`)

**Acceptance:**
- No full-tree `deepCopy()` on the attachment path.
- The JSONB bind does not round-trip through a `String`.
- Allocation per event measurably reduced under the ingest benchmark
  (`cd server && ./gradlew ingestBenchmark`, report in
  `server/build/reports/ingest-benchmark/`). Quote the **`alloc KB/env`**
  column: it counts bytes allocated on the Tomcat and worker threads and is
  GC-independent. See `docs/performance/measuring-ingest.md`.

### 2. Grouping has no migration path — **PRD, not an issue**

**Readiness:** needs a PRD before it can be triaged into issues

`Fingerprinter` writes a bare SHA-256 into `issue.fingerprint`, unique per
`(project_id, fingerprint)`.

- `server/src/main/java/dev/outpost/pipeline/Fingerprinter.java`
- `server/src/main/resources/db/migration/V2__phase1_domain.sql` (`issue`)

The first time we touch `normalizeMessage`, the in-app frame rule, or anything
else in the default fingerprint, every open issue in every deployed installation
forks in two. There is no way to ship a grouping improvement without that.

**What Bugsink does**, worth copying closely:

- Project carries `grouping_mechanism`, `previous_grouping_mechanism`,
  `grouping_mechanism_upgraded_at` (`projects/models.py`).
- A separate `Grouping` table: many groupings → one `Issue`.
- During a 30-day transition window a new event tries the current mechanism's
  key, falls back to the previous mechanism's key, and on a hit **creates a new
  Grouping row pointing at the existing Issue** (`ingest/views.py`,
  `get_grouping_path_for_event`).
- Upgrading is opt-in per project, from project settings.

Second payoff: the Grouping/Issue split makes manual issue merging and splitting
possible, which the current single-column design forecloses. Merge/unmerge and
custom fingerprint rules show up in several competitors' gap reports
(`docs/competitive/`).

**Why this is not one ticket:** it spans a schema migration, a pipeline change,
transition-window logic with its own edge cases, and project settings UI. Write
the PRD first; the issues fall out of it.

**Cheap now, very expensive later.** Do it before the grouping rules need a
change, not after.

### 3. No per-project rate limiting

**Readiness:** `ready-for-human` (needs a call on default thresholds)

We only shed load when the shared ingest queue is full, at which point we 429
*every* project, as the header admits:

- `server/src/main/java/dev/outpost/ingest/EnvelopeController.java` (`X-Sentry-Rate-Limits: 30:all:organization`)

One runaway client degrades every other project on the instance.

**The trick worth stealing** — Bugsink `ingest/event_counter.py`, `check_for_thresholds`:

- The expensive aggregate only reruns every `(threshold − current_count)` events,
  because the quota provably cannot be crossed sooner than that
  (`next_quota_check`).
- When a threshold trips, it computes the exact instant the rolling window drops
  back under the line (`below_threshold_from`) and stores it, so every subsequent
  request is a timestamp comparison, not a query.
- Counting is `max(digest_order) − min(digest_order) + 1`, not `COUNT(*)`.

Bugsink applies this at installation and project scope over 5-minute / hourly /
monthly windows, and checks at ingest *and* digest (a backlog makes the
ingest-side decision stale).

**Acceptance:**
- Per-project limits enforced, with `X-Sentry-Rate-Limits` scoped to the project
  rather than `organization`.
- A project over its limit does not affect ingest for other projects (test with
  two projects, one saturated).
- The aggregate query is amortized: assert bounded query count across N events
  in a test, not one query per event.
- Thresholds configurable, with documented defaults.

### 4. Attachments live in the event JSONB

**Readiness:** `ready-for-human` (needs a storage-shape decision)

`ErrorPipeline.withAttachments` base64-encodes attachment bytes into
`_outpost_attachments` inside the event `data` column, and
`ResymbolicationJob` reads them back from there.

- `server/src/main/java/dev/outpost/pipeline/ErrorPipeline.java`
- `server/src/main/java/dev/outpost/symbolication/ResymbolicationJob.java`

~1.37× size inflation, TOASTed, and re-read in full on every event view.
`EnvelopeParser.MAX_ITEM_BYTES` (1 MiB) caps every item, attachments included.

**Acceptance:**
- Attachment bytes no longer stored in `event.data`.
- The event detail view fetches attachments on demand, not as part of the event row.
- Oversize attachments are rejected or truncated *observably* (logged, and
  surfaced on the event).
- Events written under the old embedded format still render.

---

## P2 — support and operability affordances

### 5. No envelope capture for debugging

**Readiness:** `ready-for-agent`

Bugsink has `KEEP_ENVELOPES`: store raw envelope bytes on ingest, downloadable
by a superuser (`ingest/models.py` `StoreEnvelope`, `ingest/views.py`
`download_envelope`). Off by default, and stored even on the error paths (bad
DSN, over quota) because those are the interesting ones.

Without it, diagnosing "the SDK sends something we mishandle" means asking the
user for a tcpdump.

Envelopes are already spooled to disk (`EnvelopeSpool`, `SpoolReaper`), so this
is mostly a retention flag on files we already write.

**Acceptance:**
- Off by default; a bounded retention (count or age) when enabled.
- Captures on the error paths too, including auth failure.
- Admin-only download of the raw bytes.

### 6. No event validation on ingest

**Readiness:** `ready-for-human` (needs a call on strict vs warn default)

Malformed-but-parseable events land in JSONB and fail later at render time, in a
different process, with no attribution to the sending SDK.

Bugsink validates against the Sentry event JSON schema with a
`none`/`warn`/`strict` switch — precompiled `fastjsonschema` on the hot path,
falling back to `jsonschema` **only on failure** to produce a readable message
(`ingest/views.py`, `validate_event_data`). That fallback is the good part: fast
when valid, informative when not.

### 7. Client reports are counted and thrown away

**Readiness:** `ready-for-human` (decide: build or delete)

`ClientReportCounters` accumulates into an in-memory map that is never persisted
and never surfaced.

- `server/src/main/java/dev/outpost/ingest/ClientReportCounters.java`

Either persist and expose them (what the SDKs dropped client-side is useful
signal) or delete the component.

---

## Roadmap — **do not file as issues**

Product decisions, not work items. As issues they would sit open indefinitely.
Promote individually to a PRD if and when picked up. `docs/competitive/README.md`
ranks these against what competitors ship.

- **Tags and search.** Issue search is `title ILIKE ? OR culprit ILIKE ?`
  (`IssueController`). Bugsink, GlitchTip and Sentry have a tag model with
  auto-deduced tags (browser/OS/device via UA parsing), per-issue value
  distributions, and a `key:value` + free-text query language. Largest single
  functional gap.
- **Issue lifecycle depth.** We have `unresolved | resolved | ignored`.
  Competitors add snooze with volume-based unmute ("wake me if >100/hour"),
  resolve-by-release, resolve-in-next-release, release-aware regression
  detection, assignment, an audit trail, and issue comments.
- **Alert channels and triggers.** Teams and a generic webhook, firing on new
  Issues and uptime Incidents only. Every competitor report flags Slack,
  Discord, PagerDuty and email, plus regression and frequency triggers.
- **Email.** No SMTP subsystem at all. Invitations and password resets are
  one-time links an Admin passes on out of band (ADR-0040, ADR-0041). Mail
  would add email alerts, emailed invites and self-service "forgot password".
- **Retention by event count.** Ours is an installation-wide time window.
  Bugsink also caps stored events per project and evicts by a relevance score
  (`events/retention.py`), keeping the retained set representative across ages
  instead of collapsing to "newest N".
- **Documented public API.** `/api/internal/**` is UI-facing and undocumented,
  and the Agent API (ADR-0039) is explicitly not a stable API for scripts. Only
  `/api/0/**` (artifact upload) is a stable token-scoped surface. Bugsink ships
  DRF + OpenAPI over issues/events/projects/releases/teams.
- **Ingest surfaces we drop or 404:** minidumps / native crashes, CSP reports
  (`/security/`), cron `check_in` and `session` envelope items. Bugsink routes
  minidumps and CSP through the same digest pipeline, so they inherit grouping,
  quota and retention for free — worth copying that framing.

---

## Decided against

Recorded so it doesn't get re-litigated.

**A durable message broker (Kafka, Redis, RabbitMQ).** Violates ADR 0003
(PostgreSQL as sole durable dependency) and solves a problem we don't have at
our target volume.

**A Postgres-backed task table (`FOR UPDATE SKIP LOCKED` + `LISTEN/NOTIFY`).**
The standard no-broker pattern, and it works — but it writes every event to
Postgres twice, on exactly the path where our batch-insert design wins.
`SKIP LOCKED` exists to coordinate multiple consumers; ADR 0001 makes us
single-instance, so that coordination is unused. Bugsink deliberately put its
queue in a *separate* database for the same contention reason.

**Crash durability / at-least-once ingest.** Not a goal. Worth recording that
Bugsink does not provide it either, despite appearances: `snappea/foreman.py`
deletes the task row **before** running it — *"delete-before-run is the
implementation of our at-most-once guarantee"* — so a task in flight when the
process dies is lost, and orphaned spool files are vacuumed rather than replayed.
Its shipped `docker-compose-sample.yaml` volumes only the Postgres data dir, so
the SQLite queue and spool are discarded on container replacement anyway.

The real difference was never the guarantee — it was the size of the loss window
and whether the queue drains on shutdown. The shutdown drain and disk spooling
have since closed both without changing the guarantee we offer.

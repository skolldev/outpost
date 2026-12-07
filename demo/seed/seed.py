#!/usr/bin/env python3
"""Fills a local Outpost with a month of believable telemetry for a demo.

    docker compose up -d                 # Outpost + Postgres, without the demo profile
    python3 demo/seed/seed.py            # wipe, then backfill the last 30 days
    python3 demo/seed/seed.py --live     # ...then keep traffic flowing until Ctrl-C

The telemetry goes through the public ingest endpoint as real Sentry envelopes and the
source maps through the sentry-cli API, so grouping, rollups and symbolication are all
Outpost's own work. SQL is only used for what has no ingest path: the initial wipe and
setup, uptime history, notification history and backdating release dates.

DESTRUCTIVE: removes every Project and all telemetry, uptime and notification data in
the local database. Outpost Users, API Tokens and settings are kept.
"""

import argparse
import hashlib
import json
import secrets
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))

import issues
import sourcemaps
import traffic
import world
from transport import Outbox, Sender
from world import API, DAY, HOUR, JOBS, MINUTE, PAY, PROD, PROJECTS, RC_RELEASE, RELEASES, STAGING, STORY, STAGING_LEAD, WEB

REPO = Path(__file__).resolve().parents[2]
BACKFILL_STEP = 5 * MINUTE
LIVE_TICK = 2.0
LIVE_LAG = 35.0  # the slowest request ends this long after it starts, and nothing may be stamped in the future
LIVE_LOG_BOOST = 8  # sampled logs are a trickle; a tail on a projector needs about one line a second
UPTIME_TICK = 60.0
CI_TOKEN = "sentry-cli (storefront CI)"
DB_EXEC = ["docker", "compose", "exec", "-T", "db"]


def psql(sql, *flags):
    result = subprocess.run(
        [*DB_EXEC, "psql", "-U", "outpost", "-d", "outpost", "-v", "ON_ERROR_STOP=1",
         "-q", "-At", *flags], input=sql, cwd=REPO, capture_output=True, text=True)
    if result.returncode != 0:
        sys.exit(f"psql failed:\n{result.stderr or result.stdout}")
    return result.stdout.strip()


def quote(text):
    return "'" + str(text).replace("'", "''") + "'"


def at(t):
    return f"to_timestamp({t:.3f})"


def wait_for_outpost(base):
    for _ in range(90):
        try:
            with urllib.request.urlopen(f"{base}/readyz", timeout=3) as response:
                if response.status == 200:
                    return
        except (urllib.error.URLError, OSError):
            pass
        time.sleep(1)
    sys.exit(f"Outpost is not ready at {base}. Start it with: docker compose up -d")


def wipe_and_set_up():
    """Keeps app_user, api_token and setting: logins and personal tokens survive a re-seed."""
    token = "outpost_" + secrets.token_hex(24)
    projects = ",\n".join(
        f"({p.id}, {quote(p.slug)}, {quote(p.name)}, {quote(p.platform)}, now() - interval '{p.created_days_ago} days')"
        for p in PROJECTS)
    keys = ",\n".join(f"({p.id}, {quote(p.key)})" for p in PROJECTS)
    psql(f"""
    BEGIN;
    TRUNCATE project, event, log_record, txn, span, notification_channel, artifact_bundle, upload_chunk
        RESTART IDENTITY CASCADE;
    INSERT INTO project (id, slug, name, platform, created_at) OVERRIDING SYSTEM VALUE VALUES {projects};
    ALTER TABLE project ALTER COLUMN id RESTART WITH {len(PROJECTS) + 1};
    INSERT INTO project_key (project_id, public_key) VALUES {keys};
    DELETE FROM api_token WHERE name = {quote(CI_TOKEN)};
    INSERT INTO api_token (name, token_hash, scopes)
    VALUES ({quote(CI_TOKEN)}, {quote(hashlib.sha256(token.encode()).hexdigest())}, ARRAY['artifacts:write']);
    COMMIT;
    """)
    return token


def upload_source_maps(base, token):
    """Every storefront build except the release candidate, whose CI upload never ran."""
    versions = [f"{WEB.slug}@{version}" for version, _ in RELEASES[WEB.slug]]
    for release in versions:
        sourcemaps.upload_bundle(base, token, WEB.slug, release)
    return len(versions)


def backfill(start, end):
    t = start
    total = int((end - start) / BACKFILL_STEP)
    began = time.time()
    step = 0
    while t < end:
        next_t = min(t + BACKFILL_STEP, end)
        traffic.emit_window(t, next_t)
        t = next_t
        step += 1
        if step % 288 == 0 or t >= end:
            counts = traffic.OUT.counts
            rate = step / max(time.time() - began, 0.001)
            print(f"  day {step // 288:>2} of {total // 288}: {counts['events']:,} events, "
                  f"{counts['transactions']:,} transactions, {counts['logs']:,} logs "
                  f"({(total - step) / rate:.0f}s left)", flush=True)
    traffic.OUT.flush()


def wait_for_drain(expected):
    """Ingest answers before it stores, so check that every row we sent has landed."""
    query = "SELECT (SELECT count(*) FROM event), (SELECT count(*) FROM txn), (SELECT count(*) FROM log_record), (SELECT count(*) FROM span)"
    best, stalled = None, 0
    while True:
        stored = [int(n) for n in psql(query).split("|")]
        if stored == expected:
            return stored
        if stored == best:
            stalled += 1
            if stalled > 8:
                print(f"  ! stopped short of what was sent: stored {stored}, sent {expected}", file=sys.stderr)
                return stored
        else:
            best, stalled = stored, 0
        time.sleep(2)


# --- What ingest cannot do ---------------------------------------------------


def backdate_releases():
    """Releases are auto-created with created_at = now(); put them where they happened."""
    rows = []
    for project in PROJECTS:
        for version, deployed in RELEASES[project.slug]:
            rows.append(f"({project.id}, {quote(f'{project.slug}@{version}')}, {at(deployed - STAGING_LEAD)})")
    rows.append(f"({WEB.id}, {quote(RC_RELEASE)}, {at(world.NOW - 1.2 * DAY)})")
    psql(f"""
    UPDATE release r SET created_at = v.at
    FROM (VALUES {', '.join(rows)}) AS v (project_id, version, at)
    WHERE r.project_id = v.project_id AND r.version = v.version;
    """)


def resolve_fixed_issues():
    """Mark as resolved via one stored Event of each fixed Issue; no need to know fingerprints."""
    ids = [i.example_event for i in traffic.ISSUES.values() if i.resolved and i.example_event]
    if ids:
        listed = ", ".join(f"{quote(i)}::uuid" for i in ids)
        psql(f"UPDATE issue SET status = 'resolved' WHERE id IN (SELECT issue_id FROM event WHERE id IN ({listed}));")


MONITORS = [
    # project, environment, url, interval, median latency, [(start, end, status, error)]
    (WEB, PROD, "https://www.larkspur.example/", 60, 142, "older-cdn"),
    (API, PROD, "https://api.larkspur.example/actuator/health", 60, 38, "api"),
    (PAY, PROD, "https://pay.larkspur.example/healthz", 60, 44, "pay"),
    (JOBS, PROD, "https://carriers.larkspur.example/gateway/ping", 300, 310, "carrier"),
    (WEB, PROD, "https://www.larkspur.example/checkout/health", 300, 96, "none"),
    (API, STAGING, "https://api.staging.larkspur.example/actuator/health", 300, 52, "staging"),
    (WEB, STAGING, "https://staging.larkspur.example/", 300, 188, "staging"),
]


def outage_windows(kind):
    s = STORY
    timeout = "java.net.http.HttpTimeoutException: request timed out"
    connect = "java.net.ConnectException: Connection refused"
    tables = {
        "older-cdn": [(world.ago(71, 4, 12), world.ago(71, 4, 21), 503, "HTTP 503"),
                      (world.ago(44, 21, 3), world.ago(44, 21, 27), 502, "HTTP 502")],
        "api": [(world.ago(58, 6, 40), world.ago(58, 6, 49), None, connect),
                (s.redis_failover.start + 120, s.redis_failover.end - 300, 503, "HTTP 503"),
                (s.db_pool.start + 240, s.db_pool.end - 180, 503, "HTTP 503")],
        "pay": [(s.psp_outage.start + 300, s.psp_outage.end - 120, 503, "HTTP 503")],
        "carrier": [(world.ago(13, 9, 15), world.ago(13, 9, 40), 502, "HTTP 502"),
                    (s.carrier_degraded.start + 1800, world.NOW + DAY, None, timeout)],
        "staging": [(world.ago(30, 7, 0), world.ago(30, 7, 35), None, connect),
                    (world.ago(12, 15, 5), world.ago(12, 15, 25), 503, "HTTP 503")],
        "none": [],
    }
    return tables[kind]


def seed_uptime():
    """Monitors are parked (next_check_at far ahead): the scheduler would probe fictional hosts."""
    statements = []
    for project, env, url, interval, latency, kind in MONITORS:
        windows = outage_windows(kind)
        values = ", ".join(f"({at(a)}, {at(b)}, {'NULL' if code is None else code}::int, {quote(error)})"
                           for a, b, code, error in windows) or "(NULL::timestamptz, NULL::timestamptz, NULL::int, NULL::text)"
        statements.append(f"""
        WITH monitor AS (
            INSERT INTO uptime_monitor (project_id, environment, url, interval_seconds, timeout_seconds, next_check_at, created_at)
            VALUES ({project.id}, {quote(env)}, {quote(url)}, {interval}, 10, now() + interval '30 days', now() - interval '120 days')
            RETURNING id
        ), outage (a, b, code, error) AS (VALUES {values})
        INSERT INTO uptime_check (monitor_id, checked_at, success, status_code, latency_ms, error,
                                  failure_kind, requested_url, final_url, response_excerpt, response_headers)
        SELECT monitor.id, ts, o.a IS NULL,
               CASE WHEN o.a IS NULL THEN 200 ELSE o.code END,
               CASE WHEN o.a IS NULL
                    THEN ({latency} * (0.85 + 0.3 * random() + 0.25 * sin(extract(hour FROM ts) / 24 * 6.28)))::int
                         + CASE WHEN random() < 0.01 THEN (random() * {latency} * 6)::int ELSE 0 END
                    WHEN o.code IS NULL THEN 10000 ELSE ({latency} * 3 * (1 + random()))::int END,
               o.error,
               CASE WHEN o.a IS NULL THEN NULL WHEN o.code IS NOT NULL THEN 'http_status'
                    WHEN o.error LIKE '%Timeout%' THEN 'timeout' ELSE 'connection_refused' END,
               CASE WHEN o.a IS NOT NULL THEN {quote(url)} END,
               CASE WHEN o.code IS NOT NULL THEN {quote(url)} END,
               CASE WHEN o.code IS NOT NULL
                    THEN '<html><head><title>' || o.code || '</title></head><body><h1>' || o.error
                         || '</h1><p>The upstream is not responding. Retry later.</p></body></html>' END,
               CASE WHEN o.code IS NOT NULL
                    THEN '{{"content-type": "text/html", "server": "nginx", "retry-after": "30"}}'::jsonb END
        FROM monitor, generate_series(now() - interval '89 days', now(), make_interval(secs => {interval})) ts
        LEFT JOIN outage o ON ts >= o.a AND ts < o.b;
        """)
        for a, b, _, error in windows:
            closed = at(b) if b < world.NOW else "NULL"
            statements.append(f"""
            INSERT INTO uptime_incident (monitor_id, opened_at, closed_at, last_error)
            SELECT id, {at(a + 2 * interval)}, {closed}, {quote(error)} FROM uptime_monitor WHERE url = {quote(url)};
            """)
    statements.append("""
    UPDATE uptime_check c SET incident_id = i.id
    FROM uptime_incident i
    WHERE c.monitor_id = i.monitor_id AND NOT c.success
      AND c.checked_at < coalesce(i.closed_at, 'infinity')
      AND c.checked_at > coalesce((SELECT max(s.checked_at) FROM uptime_check s
                                   WHERE s.monitor_id = i.monitor_id AND s.success AND s.checked_at < i.opened_at),
                                  '-infinity');
    UPDATE uptime_monitor m SET consecutive_failures = sub.n
    FROM (SELECT c.monitor_id, count(*) AS n FROM uptime_check c JOIN uptime_incident i
          ON i.monitor_id = c.monitor_id AND i.closed_at IS NULL AND c.checked_at >= i.opened_at GROUP BY 1) sub
    WHERE sub.monitor_id = m.id;
    -- The stripes read this rollup, which only the backend's probe path maintains.
    INSERT INTO uptime_check_daily (monitor_id, day, total, failures, success_latency_sum_ms)
    SELECT monitor_id, (checked_at AT TIME ZONE 'UTC')::date, count(*),
           count(*) FILTER (WHERE NOT success), coalesce(sum(latency_ms) FILTER (WHERE success), 0)
    FROM uptime_check GROUP BY 1, 2;
    """)
    psql("\n".join(statements))


def seed_notifications():
    """The webhook hosts are fictional, so a real delivery attempt would be recorded as failed."""
    psql(f"""
    INSERT INTO notification_channel (name, type, url, enabled, triggers, project_filter, environment_filter, created_at) VALUES
      ('On-call (Teams)', 'teams', 'https://larkspur.webhook.office.example/webhookb2/oncall',
       true, ARRAY['new_issue','incident_started','incident_resolved'], '{{}}', ARRAY['production'], now() - interval '90 days'),
      ('Payments squad (Teams)', 'teams', 'https://larkspur.webhook.office.example/webhookb2/payments',
       true, ARRAY['new_issue'], ARRAY[{PAY.id}, {API.id}]::bigint[], ARRAY['production'], now() - interval '61 days'),
      ('Status page bridge', 'generic_json', 'https://status.larkspur.example/hooks/outpost',
       true, ARRAY['incident_started','incident_resolved'], '{{}}', '{{}}', now() - interval '84 days');

    INSERT INTO notification_history (channel_id, trigger_type, status, summary, error_detail, created_at, updated_at)
    SELECT c.id, 'new_issue',
           CASE WHEN random() < 0.97 THEN 'sent' ELSE 'failed' END,
           i.title, NULL, i.first_seen + interval '3 seconds', i.first_seen + interval '4 seconds'
    FROM issue i JOIN issue_env_stats s ON s.issue_id = i.id AND s.environment = 'production'
    JOIN notification_channel c ON c.name = 'On-call (Teams)' OR (c.name LIKE 'Payments%' AND i.project_id = ANY(c.project_filter))
    WHERE i.first_seen > now() - interval '29 days';

    UPDATE notification_history SET error_detail = 'HTTP 502 from webhook' WHERE status = 'failed';

    INSERT INTO notification_history (channel_id, trigger_type, status, summary, created_at, updated_at)
    SELECT c.id, t.kind, 'sent', m.url, t.at + interval '2 seconds', t.at + interval '3 seconds'
    FROM uptime_incident u JOIN uptime_monitor m ON m.id = u.monitor_id
    CROSS JOIN LATERAL (VALUES ('incident_started', u.opened_at), ('incident_resolved', u.closed_at)) AS t (kind, at)
    JOIN notification_channel c ON c.name <> 'Payments squad (Teams)'
    WHERE t.at > now() - interval '29 days' AND (c.name = 'Status page bridge' OR m.environment = 'production');
    """)


def seed_teammates():
    """Shares the admin's password hash, so they log in with the admin password."""
    people = ("maren.holt@larkspur.example", "jonas.weber@larkspur.example", "sofia.keller@larkspur.example")
    psql("\n".join(f"""
    INSERT INTO app_user (email, password_hash, role)
    SELECT {quote(email)}, password_hash, 'member' FROM app_user ORDER BY id LIMIT 1 ON CONFLICT DO NOTHING;
    """ for email in people))


def summary():
    print(psql("""
    SELECT p.slug || ': ' || count(*) || ' issues, ' || sum(i.event_count) || ' events, ' ||
           sum(i.users_affected) || ' users affected'
    FROM issue i JOIN project p ON p.id = i.project_id GROUP BY p.slug ORDER BY p.slug;
    SELECT 'symbolication: ' || string_agg(coalesce(symbolication_status, 'null') || '=' || n, ', ')
    FROM (SELECT symbolication_status, count(*) n FROM event WHERE project_id = 1 GROUP BY 1) s;
    SELECT 'issues: ' || string_agg(status || '=' || n, ', ') FROM (SELECT status, count(*) n FROM issue GROUP BY 1) s;
    SELECT 'database size: ' || pg_size_pretty(pg_database_size('outpost'));
    """))


def go_live():
    """Keeps every signal moving so "last seen" stays fresh and the log tail has something to show."""
    print("Live traffic running. Ctrl-C to stop.", flush=True)
    world.LOG_SCALE = world.SCALE * LIVE_LOG_BOOST
    last, last_uptime = time.time() - LIVE_LAG, 0.0
    try:
        while True:
            time.sleep(LIVE_TICK)
            now = time.time() - LIVE_LAG
            traffic.emit_window(last, now)
            traffic.OUT.flush()
            last = now
            if now - last_uptime >= UPTIME_TICK:
                last_uptime = now
                psql("""
                WITH c AS (
                    INSERT INTO uptime_check (monitor_id, checked_at, success, status_code, latency_ms, error,
                                              failure_kind, requested_url, incident_id)
                    SELECT m.id, now(), i.id IS NULL, CASE WHEN i.id IS NULL THEN 200 END,
                           CASE WHEN i.id IS NULL THEN 40 + (random() * 160)::int ELSE 10000 END, i.last_error,
                           CASE WHEN i.id IS NOT NULL THEN 'timeout' END, CASE WHEN i.id IS NOT NULL THEN m.url END, i.id
                    FROM uptime_monitor m
                    LEFT JOIN uptime_incident i ON i.monitor_id = m.id AND i.closed_at IS NULL
                    RETURNING monitor_id, checked_at, success, latency_ms
                )
                INSERT INTO uptime_check_daily (monitor_id, day, total, failures, success_latency_sum_ms)
                SELECT monitor_id, (checked_at AT TIME ZONE 'UTC')::date, 1, (NOT success)::int,
                       CASE WHEN success THEN latency_ms ELSE 0 END FROM c
                ON CONFLICT (monitor_id, day) DO UPDATE SET
                    total = uptime_check_daily.total + 1,
                    failures = uptime_check_daily.failures + EXCLUDED.failures,
                    success_latency_sum_ms = uptime_check_daily.success_latency_sum_ms + EXCLUDED.success_latency_sum_ms;
                UPDATE uptime_monitor m SET consecutive_failures = consecutive_failures + 1
                FROM uptime_incident i WHERE i.monitor_id = m.id AND i.closed_at IS NULL;
                """)
    except KeyboardInterrupt:
        print("\nStopping live traffic.")


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--url", default="http://localhost:8080")
    parser.add_argument("--scale", type=float, default=1.0, help="volume multiplier (0.05 for a quick look)")
    parser.add_argument("--random-seed", type=int, default=20261105)
    parser.add_argument("--live", action="store_true", help="keep sending traffic after the backfill")
    parser.add_argument("--live-only", action="store_true", help="skip the wipe and backfill, only send live traffic")
    parser.add_argument("--db-container", help="seed this Postgres container instead of the compose db service")
    args = parser.parse_args()
    if args.db_container:
        DB_EXEC[:] = ["docker", "exec", "-i", args.db_container]

    now = time.time()
    world.init(now, args.random_seed if not args.live_only else int(now), args.scale)
    world.build_story()
    world.build_people()
    traffic.ISSUES.update(issues.build_issues())

    wait_for_outpost(args.url)
    sender = Sender(args.url)
    traffic.OUT = Outbox(sender)

    if args.live_only:
        go_live()
        sender.close()
        return

    started = time.time()
    print("Wiping projects and telemetry...", flush=True)
    token = wipe_and_set_up()
    print(f"Uploading source maps: {upload_source_maps(args.url, token)} storefront releases", flush=True)
    print("Backfilling 30 days through the ingest endpoint...", flush=True)
    backfill(now - world.WINDOW_DAYS * DAY, time.time())

    counts = traffic.OUT.counts
    print("Waiting for ingest to drain...", flush=True)
    while not sender.pending.empty():
        time.sleep(0.5)
    time.sleep(1)
    wait_for_drain([counts["events"], counts["transactions"], counts["logs"], counts["spans"]])

    print("Applying what ingest can't: release dates, statuses, uptime, notifications...", flush=True)
    backdate_releases()
    resolve_fixed_issues()
    seed_uptime()
    seed_notifications()
    seed_teammates()
    psql("VACUUM ANALYZE;")
    print(f"\nDone in {(time.time() - started) / 60:.1f} minutes.")
    summary()

    if args.live:
        go_live()
    sender.close()


if __name__ == "__main__":
    main()

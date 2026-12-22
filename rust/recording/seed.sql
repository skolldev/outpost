SET TIME ZONE 'UTC';

-- Telemetry is dated January 2026 so that requests with explicit windows never age. Uptime data is dated 10 days back,
-- because Outpost shows only the last 90 days of it. record.sh masks every date after January 2026.

UPDATE setting SET value = repeat('11', 32) WHERE key = 'session.signing-secret';

INSERT INTO app_user (email, password_hash, role, created_at)
SELECT v.email, a.password_hash, v.role, v.at::timestamptz
FROM app_user a, (VALUES ('member@local', 'member', '2026-01-02T09:00:00Z'),
                         ('second@local', 'admin', '2026-01-03T09:00:00Z'),
                         ('leaver@local', 'member', '2026-01-04T09:00:00Z')) v(email, role, at)
WHERE a.id = 1 ORDER BY v.at;
UPDATE app_user SET created_at = '2026-01-01T09:00:00Z' WHERE id = 1;

INSERT INTO api_token (name, token_hash, scopes, owner_user_id, created_at, expires_at)
SELECT n, encode(sha256(t::bytea), 'hex'), string_to_array(s, ','), o, '2026-01-05T10:00:00Z', e::timestamptz
FROM (VALUES ('ci upload', 'outpost_recording_artifacts', 'artifacts:write', NULL::bigint, NULL),
             ('agent', 'outpost_recording_read', 'telemetry:read', 1, NULL),
             ('tui', 'outpost_recording_tui', 'telemetry:read,issues:write', 2, NULL),
             ('old', 'outpost_recording_expired', 'telemetry:read,issues:write', 2, '2026-01-06T10:00:00Z'),
             ('never used', 'outpost_recording_fresh', 'telemetry:read', 1, NULL)) v(n, t, s, o, e);

INSERT INTO project (slug, name, platform, created_at) VALUES
    ('shop', 'Shop', 'java-spring-boot', '2026-01-01T10:00:00Z'),
    ('web', 'aWeb Zürich', 'javascript-angular', '2026-01-01T11:00:00Z'),
    ('empty', 'Empty', NULL, '2026-01-01T12:00:00Z'),
    ('doomed', 'Doomed', 'python', '2026-01-01T13:00:00Z');
INSERT INTO project_key (project_id, public_key, is_active, created_at) VALUES
    (1, repeat('a1', 16), true, '2026-01-01T10:00:00Z'), (1, repeat('a2', 16), false, '2026-01-01T10:01:00Z'),
    (2, repeat('b1', 16), true, '2026-01-01T11:00:00Z'), (4, repeat('d1', 16), true, '2026-01-01T13:00:00Z');
INSERT INTO environment (project_id, name) VALUES
    (1, 'production'), (1, 'staging'), (1, 'eu,west'), (2, 'production'), (2, 'preview'), (4, 'production');
INSERT INTO release (project_id, version, created_at) VALUES
    (1, 'shop@1.0.0', '2026-01-05T08:00:00Z'), (1, 'shop@1.1.0', '2026-01-12T08:00:00Z'),
    (1, 'uploaded only', '2026-01-13T08:00:00Z'), (2, 'web@7', '2026-01-06T08:00:00Z');
INSERT INTO release_first_seen (project_id, release, environment, first_seen) VALUES
    (1, 'shop@1.0.0', 'staging', '2026-01-05T08:30:00Z'), (1, 'shop@1.0.0', 'production', '2026-01-05T10:00:00Z'),
    (1, 'shop@1.1.0', 'production', '2026-01-12T10:00:00Z'), (2, 'web@7', 'production', '2026-01-06T10:00:00Z');

DO $$
DECLARE t text; w date;
BEGIN
    FOREACH t IN ARRAY ARRAY['event', 'log_record', 'txn', 'span'] LOOP
        FOR w IN SELECT generate_series('2025-12-29'::date, '2026-01-26'::date, '7 days')::date LOOP
            EXECUTE format('CREATE TABLE IF NOT EXISTS %I PARTITION OF %I FOR VALUES FROM (%L) TO (%L)',
                t || '_p' || to_char(w, 'YYYYMMDD'), t, w::text || 'T00:00:00Z', (w + 7)::text || 'T00:00:00Z');
        END LOOP;
    END LOOP;
END $$;


INSERT INTO issue (project_id, fingerprint, title, culprit, level, status, first_seen, last_seen)
SELECT CASE WHEN g % 4 = 0 THEN 2 ELSE 1 END, 'seed-' || g,
       CASE g WHEN 2 THEN 'TypeError: 100%_sure "ünïcode" 😀' WHEN 3 THEN 'a\b' ELSE 'IllegalStateException: order ' || g END,
       CASE WHEN g % 6 <> 0 THEN 'dev.shop.OrderService in load' || g END,
       (ARRAY['error', 'fatal', 'warning'])[1 + g % 3], CASE WHEN g % 7 = 0 THEN 'resolved' WHEN g = 5 THEN 'muted' ELSE 'unresolved' END,
       '2026-01-05T10:00:00Z', '2026-01-05T10:00:00Z'
FROM generate_series(1, 60) g ORDER BY g;
UPDATE issue SET drops_new_events = true, dropped_event_count = 4, last_dropped_at = '2026-01-15T00:00:00.123456Z' WHERE id = 5;

INSERT INTO event (id, project_id, issue_id, environment, release, "timestamp", trace_id, level, message, exception_type,
                   user_ident, data, symbolication_status)
SELECT md5('event' || i.id || '-' || n)::uuid, i.project_id, i.id,
       CASE WHEN n % 3 = 1 AND i.project_id = 1 THEN 'staging' WHEN n % 11 = 5 AND i.project_id = 1 THEN 'eu,west' ELSE 'production' END,
       CASE WHEN i.project_id = 2 THEN 'web@7' WHEN n % 2 = 0 THEN 'shop@1.0.0' WHEN n % 5 = 0 THEN NULL ELSE 'shop@1.1.0' END,
       '2026-01-05T10:00:00Z'::timestamptz + make_interval(hours => (n * 7 + i.id * 5)::int, secs => n * 0.001 + i.id * 0.000001),
       CASE WHEN n % 2 = 0 THEN md5('trace' || (n % 6)) END, i.level, 'message ' || n, split_part(i.title, ':', 1),
       CASE WHEN n % 4 <> 0 THEN 'user-' || (n % 9) END,
       jsonb_build_object('event_id', md5('event' || i.id || '-' || n), 'platform', 'java', 'level', i.level, 'seq', n,
           'big', 12345678901234567890, 'float', 1e21, 'small', 0.000001, 'text', E'tab\t "q" 😀 é',
           'user', jsonb_build_object('id', 'user-' || (n % 9), 'email', 'u@example.com'),
           'tags', jsonb_build_object('region', 'eu'),
           'breadcrumbs', jsonb_build_array(jsonb_build_object('message', 'clicked', 'category', 'ui')),
           'exception', jsonb_build_object('values', jsonb_build_array(jsonb_build_object('type', split_part(i.title, ':', 1),
               'value', 'order ' || i.id, 'stacktrace', jsonb_build_object('frames', jsonb_build_array(
                   jsonb_build_object('module', 'org.apache.Valve', 'function', 'invoke', 'in_app', false, 'lineno', 74),
                   jsonb_build_object('module', 'dev.shop.OrderService', 'filename', 'OrderService.java', 'function', 'load' || i.id,
                       'in_app', true, 'lineno', 88))))))),
       'none'
FROM issue i, generate_series(1, CASE WHEN i.id = 1 THEN 60 ELSE 1 + 3 * (i.id % 5) END) n;

INSERT INTO issue_env_stats SELECT issue_id, environment, count(*), max("timestamp") FROM event GROUP BY 1, 2;
INSERT INTO issue_release_env_stats SELECT issue_id, project_id, release, environment, count(*), min("timestamp"), max("timestamp")
FROM event WHERE release IS NOT NULL GROUP BY 1, 2, 3, 4;
INSERT INTO issue_user_stats SELECT DISTINCT issue_id, md5(user_ident)::uuid FROM event WHERE user_ident IS NOT NULL;
UPDATE issue i SET first_seen = e.a, last_seen = e.b, last_received_at = e.b, event_count = e.n, users_affected = e.u
FROM (SELECT issue_id, min("timestamp") a, max("timestamp") b, count(*) n, count(DISTINCT user_ident) u FROM event GROUP BY 1) e
WHERE e.issue_id = i.id;

INSERT INTO log_record (id, project_id, environment, "timestamp", trace_id, span_id, level, severity_number, body, attributes, release)
SELECT md5('log' || g)::uuid, 1 + g % 2, CASE WHEN g % 5 = 0 AND g % 2 = 0 THEN 'staging' ELSE 'production' END,
       '2026-01-05T10:00:00Z'::timestamptz + make_interval(mins => g * 37, secs => g * 0.000001),
       CASE WHEN g % 3 = 0 THEN md5('trace' || (g % 6)) END, CASE WHEN g % 3 = 0 THEN lpad(to_hex(g), 16, '0') END,
       (ARRAY['trace', 'debug', 'info', 'warn', 'error', 'fatal'])[1 + g % 6], CASE WHEN g % 13 <> 0 THEN 1 + 4 * (g % 6) END,
       CASE WHEN g = 7 THEN '100%_done "ünïcode" 😀' ELSE 'checkout step ' || (g % 12) || ' for order ' || g END,
       jsonb_build_object('order.id', g % 10, 'order.text', (g % 10)::text, 'http.status', 200 + g % 5, 'ratio', g / 8.0,
           'ok', g % 2 = 0, 'logger.name', 'dev.shop.OrderService', 'list', jsonb_build_array(1, 'a'))
           || CASE WHEN g % 4 = 0 THEN '{"rare": "x=y"}'::jsonb ELSE '{}' END,
       CASE WHEN g % 2 = 0 THEN 'shop@1.0.0' ELSE 'web@7' END
FROM generate_series(1, 260) g;
INSERT INTO log_attribute_key SELECT l.project_id, a.key, max(l."timestamp"), count(*)
FROM log_record l, jsonb_each(l.attributes) a WHERE jsonb_typeof(a.value) IN ('string', 'number', 'boolean') GROUP BY 1, 2;

INSERT INTO txn (id, project_id, environment, release, trace_id, span_id, parent_span_id, name, op, start_ts, end_ts, duration_ms, status, data)
SELECT md5('txn' || g)::uuid, 1 + g % 2, CASE WHEN g % 5 = 0 AND g % 2 = 0 THEN 'staging' ELSE 'production' END,
       CASE WHEN g % 2 = 0 THEN 'shop@1.0.0' ELSE 'web@7' END, md5('trace' || (g % 75)), lpad(to_hex(g), 16, '0'),
       CASE WHEN g > 75 THEN lpad(to_hex(g - 75), 16, '0') END,
       (ARRAY['GET /orders/{id}', 'POST /orders', '/products/:id', 'nightly 100%'])[1 + g % 4],
       (ARRAY['http.server', 'http.server', 'pageload', NULL])[1 + g % 4], s.ts, s.ts + make_interval(secs => d.ms / 1000), d.ms,
       (ARRAY['ok', 'internal_error', NULL])[1 + g % 3], jsonb_build_object('tags', jsonb_build_object('n', g))
FROM generate_series(1, 150) g, LATERAL (SELECT '2026-01-05T11:00:00Z'::timestamptz + make_interval(mins => g * 53) ts) s,
     LATERAL (SELECT (10 + (g * g) % 700 + 0.25)::double precision ms) d;
INSERT INTO span (id, txn_id, project_id, trace_id, span_id, parent_span_id, op, description, start_ts, end_ts, duration_ms, status, data)
SELECT md5('span' || t.id || s)::uuid, t.id, t.project_id, t.trace_id, substr(md5(t.span_id || s), 1, 16), t.span_id,
       (ARRAY['db.sql.query', 'http.client'])[1 + s % 2], 'SELECT ' || s, t.start_ts + make_interval(secs => s * 0.001),
       t.start_ts + make_interval(secs => s * 0.002), s, 'ok', jsonb_build_object('db.system', 'postgresql', 'n', s)
FROM txn t, generate_series(1, 3) s;

INSERT INTO uptime_monitor (project_id, environment, url, interval_seconds, timeout_seconds, consecutive_failures, next_check_at, created_at) VALUES
    (1, 'production', 'https://shop.invalid/health', 60, 10, 0, '2099-01-01', '2026-01-02T00:00:00Z'),
    (2, 'production', 'https://web.invalid/', 300, 5, 4, '2099-01-01', '2026-01-02T00:00:00Z'),
    (2, 'preview', 'http://preview.invalid/', 3600, 30, 0, '2099-01-01', '2026-01-02T00:00:00Z');
INSERT INTO uptime_incident (monitor_id, opened_at, closed_at, last_error) VALUES
    (1, date_trunc('day', now()) - interval '240 hours' + interval '603 minutes', date_trunc('day', now()) - interval '240 hours' + interval '660 minutes', 'HTTP 503'), (2, date_trunc('day', now()) - interval '240 hours' + interval '5763 minutes', NULL, 'request timed out');
INSERT INTO uptime_check (monitor_id, checked_at, success, status_code, latency_ms, error, failure_kind, requested_url, final_url,
                          response_excerpt, response_headers, incident_id)
SELECT 1, date_trunc('day', now()) - interval '240 hours' + make_interval(mins => 600 + g), g NOT BETWEEN 1 AND 55, CASE WHEN g BETWEEN 1 AND 55 THEN 503 ELSE 200 END,
       40 + g, CASE WHEN g BETWEEN 1 AND 55 THEN 'HTTP 503' END, CASE WHEN g BETWEEN 1 AND 55 THEN 'http_status' END,
       CASE WHEN g BETWEEN 1 AND 55 THEN 'https://shop.invalid/health' END, CASE WHEN g BETWEEN 1 AND 55 THEN 'https://shop.invalid/down' END,
       CASE WHEN g BETWEEN 1 AND 55 THEN '<h1>Down 😀</h1>' END, CASE WHEN g BETWEEN 1 AND 55 THEN '{"server": "nginx", "retry-after": "5"}'::jsonb END,
       CASE WHEN g BETWEEN 1 AND 55 THEN 1 END
FROM generate_series(0, 70) g;
INSERT INTO uptime_check (monitor_id, checked_at, success, latency_ms, error, failure_kind, requested_url, incident_id)
SELECT 2, date_trunc('day', now()) - interval '240 hours' + make_interval(mins => 5760 + g), false, 5000, 'request timed out', 'timeout', 'https://web.invalid/', 2
FROM generate_series(0, 3) g;
INSERT INTO uptime_check_daily (monitor_id, day, total, failures, success_latency_sum_ms)
SELECT m, (now() AT TIME ZONE 'UTC')::date - d, 100, CASE WHEN d % 9 = 0 THEN 7 ELSE 0 END, (100 - CASE WHEN d % 9 = 0 THEN 7 ELSE 0 END) * (40 + d)
FROM generate_series(1, 2) m, generate_series(1, 60) d;

INSERT INTO notification_channel (name, type, url, enabled, triggers, project_filter, environment_filter, created_at) VALUES
    ('Ops', 'teams', 'http://127.0.0.1:9/teams', true, '{incident_started,incident_resolved}', '{1}', '{production}', '2026-01-03T10:00:00Z'),
    ('Paused', 'generic_json', 'http://127.0.0.1:9/json', false, '{new_issue}', '{}', '{}', '2026-01-03T11:00:00Z');
INSERT INTO notification_history (channel_id, trigger_type, status, summary, error_detail, created_at, updated_at)
SELECT 1, (ARRAY['incident_started', 'incident_resolved'])[1 + g % 2], (ARRAY['sent', 'failed', 'suppressed'])[1 + g % 3], 'summary ' || g,
       CASE WHEN g % 3 = 1 THEN 'HTTP 500' END, '2026-01-10T10:00:00Z'::timestamptz + make_interval(mins => g), '2026-01-10T10:00:01Z'::timestamptz + make_interval(mins => g)
FROM generate_series(1, 60) g;

INSERT INTO invitation (secret_hash, role, note, created_by, created_at, expires_at) VALUES
    (encode(sha256('recording-invite'), 'hex'), 'member', 'for Kim', 1, '2026-01-04T10:00:00Z', '2099-01-01'),
    (encode(sha256('recording-invite-old'), 'hex'), 'admin', NULL, 1, '2026-01-04T10:00:00Z', '2026-01-05T10:00:00Z');
INSERT INTO password_reset (secret_hash, user_id, created_by, created_at, expires_at) VALUES
    (encode(sha256('recording-reset'), 'hex'), 2, 1, '2026-01-04T10:00:00Z', '2099-01-01');
ANALYZE;

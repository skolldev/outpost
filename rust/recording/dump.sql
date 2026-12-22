SET TIME ZONE 'UTC';
SELECT 'setting', key, value FROM setting WHERE key <> 'session.signing-secret' ORDER BY key;
SELECT 'user', id, email, role, password_reset_by, password_hash = first_value(password_hash) OVER (ORDER BY id) FROM app_user ORDER BY id;
SELECT 'token', id, name, scopes, owner_user_id, expires_at - created_at, last_used_at IS NOT NULL FROM api_token ORDER BY id;
SELECT 'invitation', id, role, note, created_by, expires_at - created_at FROM invitation ORDER BY id;
SELECT 'reset', id, user_id, created_by, expires_at - created_at FROM password_reset ORDER BY id;
SELECT 'project', id, slug, name, platform FROM project ORDER BY id;
SELECT 'key', id, project_id, is_active FROM project_key ORDER BY id;
SELECT 'environment', project_id, name FROM environment ORDER BY 2, 3;
SELECT 'release', project_id, version, first_seen_not_retained FROM release ORDER BY 2, 3;
SELECT 'first_seen', project_id, release, environment FROM release_first_seen ORDER BY 2, 3, 4;
SELECT 'issue', id, project_id, fingerprint, title, culprit, level, status, event_count, users_affected, drops_new_events, dropped_event_count
FROM issue WHERE id > 60 OR status <> 'unresolved' OR drops_new_events ORDER BY project_id, fingerprint;
SELECT 'issue_env', i.fingerprint, s.environment, s.event_count FROM issue_env_stats s JOIN issue i ON i.id = s.issue_id WHERE i.id > 60 ORDER BY 2, 3;
SELECT 'issue_release', i.fingerprint, s.release, s.environment, s.event_count FROM issue_release_env_stats s JOIN issue i ON i.id = s.issue_id WHERE i.id > 60 ORDER BY 2, 3, 4;
SELECT 'event', id, project_id, environment, release, trace_id, level, message, exception_type, user_ident, symbolication_status, raw IS NOT NULL, data
FROM event WHERE "timestamp" >= '2026-02-01' ORDER BY project_id, id;
SELECT 'log', project_id, environment, trace_id, span_id, level, severity_number, release, body, attributes
FROM log_record WHERE "timestamp" >= '2026-02-01' ORDER BY project_id, body, attributes::text;
SELECT 'log_key', project_id, key, record_count FROM log_attribute_key ORDER BY 2, 3;
SELECT 'txn', project_id, environment, release, trace_id, span_id, parent_span_id, name, op, duration_ms, status, data
FROM txn WHERE start_ts >= '2026-02-01' ORDER BY project_id, span_id;
SELECT 'span', s.project_id, s.trace_id, s.span_id, s.parent_span_id, s.op, s.description, s.duration_ms, s.status, s.data, t.span_id
FROM span s LEFT JOIN txn t ON t.id = s.txn_id WHERE s.start_ts >= '2026-02-01' ORDER BY s.project_id, s.span_id;
SELECT 'telemetry', (SELECT count(*) FROM event), (SELECT count(*) FROM log_record), (SELECT count(*) FROM txn), (SELECT count(*) FROM span);
SELECT 'monitor', id, project_id, environment, url, interval_seconds, timeout_seconds, consecutive_failures FROM uptime_monitor ORDER BY id;
SELECT 'channel', id, name, type, url, enabled, triggers, project_filter, environment_filter FROM notification_channel ORDER BY id;
SELECT 'history', id, channel_id, trigger_type, status, summary FROM notification_history WHERE id > 60 ORDER BY id;
SELECT 'bundle', id, checksum, length(raw) FROM artifact_bundle ORDER BY id;
SELECT 'bundle_release', bundle_id, project_id, release FROM artifact_bundle_release ORDER BY 2, 3, 4;
SELECT 'artifact', id, bundle_id, debug_id, artifact_type, file_path, headers FROM artifact ORDER BY id;
SELECT 'chunk', sha1, length(content) FROM upload_chunk ORDER BY sha1;

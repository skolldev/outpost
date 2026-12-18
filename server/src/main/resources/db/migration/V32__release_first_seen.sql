ALTER TABLE release ADD COLUMN first_seen_not_retained boolean NOT NULL DEFAULT false;

UPDATE release SET first_seen_not_retained = true
WHERE EXISTS (SELECT 1 FROM setting WHERE key = 'data_retention_enabled' AND value = 'true')
  AND created_at < now() - make_interval(hours => 24 * coalesce((
          SELECT value::int FROM setting
          WHERE key = 'data_retention_days' AND value IN ('30', '60', '90', '180')
      ), 90));

CREATE TABLE release_first_seen (
    project_id  bigint NOT NULL REFERENCES project (id) ON DELETE CASCADE,
    release     text NOT NULL,
    environment text NOT NULL,
    first_seen  timestamptz NOT NULL,
    PRIMARY KEY (project_id, release, environment)
);

INSERT INTO release_first_seen (project_id, release, environment, first_seen)
SELECT seen.project_id, seen.release, seen.environment, min(seen.first_seen)
FROM (
    SELECT project_id, release, environment, min("timestamp") AS first_seen
    FROM event
    WHERE release IS NOT NULL AND btrim(release) <> ''
    GROUP BY project_id, release, environment
    UNION ALL
    SELECT project_id, release, environment, min(start_ts)
    FROM txn
    WHERE release IS NOT NULL AND btrim(release) <> ''
    GROUP BY project_id, release, environment
    UNION ALL
    SELECT project_id, release, environment, min("timestamp")
    FROM log_record
    WHERE release IS NOT NULL AND btrim(release) <> ''
    GROUP BY project_id, release, environment
) seen
JOIN release r ON r.project_id = seen.project_id AND r.version = seen.release
WHERE NOT r.first_seen_not_retained
GROUP BY seen.project_id, seen.release, seen.environment;

CREATE TABLE issue_release_env_stats (
    issue_id    bigint NOT NULL REFERENCES issue (id) ON DELETE CASCADE,
    project_id  bigint NOT NULL,
    release     text NOT NULL,
    environment text NOT NULL,
    event_count bigint NOT NULL DEFAULT 0,
    first_seen  timestamptz NOT NULL,
    last_seen   timestamptz NOT NULL,
    PRIMARY KEY (issue_id, release, environment)
);

INSERT INTO issue_release_env_stats (issue_id, project_id, release, environment, event_count, first_seen, last_seen)
SELECT e.issue_id, i.project_id, e.release, e.environment, count(*), min(e."timestamp"), max(e."timestamp")
FROM event e
JOIN issue i ON i.id = e.issue_id
WHERE e.release IS NOT NULL AND btrim(e.release) <> ''
GROUP BY e.issue_id, i.project_id, e.release, e.environment;

CREATE INDEX idx_issue_release_env_stats_project_release
    ON issue_release_env_stats (project_id, release, issue_id);

DROP TABLE issue_release_stats;

CREATE TABLE log_attribute_key (
    project_id   bigint NOT NULL REFERENCES project (id) ON DELETE CASCADE,
    key          text NOT NULL,
    last_seen    timestamptz NOT NULL,
    record_count bigint NOT NULL CHECK (record_count > 0),
    PRIMARY KEY (project_id, key)
);

INSERT INTO log_attribute_key (project_id, key, last_seen, record_count)
SELECT l.project_id, a.key, max(l."timestamp"), count(*)
FROM log_record l
JOIN project p ON p.id = l.project_id
CROSS JOIN LATERAL jsonb_each(CASE WHEN jsonb_typeof(l.attributes) = 'object' THEN l.attributes ELSE '{}' END) a
WHERE jsonb_typeof(a.value) IN ('string', 'number', 'boolean')
GROUP BY l.project_id, a.key;

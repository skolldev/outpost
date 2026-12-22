DO $$
DECLARE
    deleted bigint[] := ARRAY(
        SELECT id FROM generate_series(1, (SELECT last_value FROM project_id_seq)) AS id
        WHERE NOT EXISTS (SELECT 1 FROM project WHERE project.id = id.id)
    );
BEGIN
    IF cardinality(deleted) > 0 THEN
        DELETE FROM log_record WHERE project_id = ANY (deleted);
        DELETE FROM txn WHERE project_id = ANY (deleted);
        DELETE FROM span WHERE project_id = ANY (deleted);
    END IF;
END
$$;

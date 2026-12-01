UPDATE project SET name = btrim(name) WHERE name <> btrim(name);

UPDATE project SET name = slug WHERE name = '';

DO $$
DECLARE
    clash record;
    candidate text;
    attempt int;
BEGIN
    FOR clash IN
        SELECT id, name, slug
        FROM (SELECT id, name, slug, row_number() OVER (PARTITION BY lower(name) ORDER BY id) AS position
              FROM project) ranked
        WHERE position > 1
        ORDER BY id
    LOOP
        candidate := clash.name || ' (' || clash.slug || ')';
        attempt := 1;
        WHILE EXISTS (SELECT 1 FROM project WHERE lower(name) = lower(candidate) AND id <> clash.id) LOOP
            attempt := attempt + 1;
            candidate := clash.name || ' (' || clash.slug || ' ' || attempt || ')';
        END LOOP;
        UPDATE project SET name = candidate WHERE id = clash.id;
    END LOOP;
END
$$;

CREATE UNIQUE INDEX project_name_key ON project (lower(btrim(name)));

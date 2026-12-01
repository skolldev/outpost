UPDATE project SET name = btrim(name) WHERE name <> btrim(name);

UPDATE project SET name = slug WHERE name = '';

UPDATE project
SET name = project.name || ' (' || project.slug || ')'
FROM (SELECT id, row_number() OVER (PARTITION BY lower(name) ORDER BY id) AS position FROM project) ranked
WHERE ranked.id = project.id AND ranked.position > 1;

CREATE UNIQUE INDEX project_name_key ON project (lower(btrim(name)));

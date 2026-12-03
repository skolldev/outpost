# One shared definition of "named Release"

A Release counts as named when it is non-blank. That rule appears in Java
(`Releases.isNamed`) and as `btrim(release) <> ''` in the retention recount SQL
in `DataRetentionService`, plus in migrations V10 and V13, which are immutable
history.

We are not consolidating it.

## Why this is out of scope

Only two live copies exist, they express a one-line rule, and they have not
drifted. The proposed fixes either change ingest (normalise blank releases to
`NULL`, which also needs a data migration or permanent read-both logic for
existing rows) or add a test that scans every SQL statement for the predicate.
Both cost more than the risk they remove, and neither changes anything a user
sees.

If a third live query starts filtering on named Releases, or blank releases
cause a real bug, normalising at ingest is the preferred fix.

## Prior requests

- #236: "\"Is this a named Release\" is defined in three places that must be kept in sync by hand"

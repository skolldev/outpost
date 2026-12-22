# sentry-cli artifact upload compatibility

Source maps reach Outpost through an unmodified `sentry-cli`, so the `artifacts` package implements the subset of Sentry's chunk-upload and artifact-bundle protocol that the CLI needs, using the CLI's own wire format. Assembly is synchronous, which means the first assemble response is already final.

## Decisions

- **The wire format is camelCase.** The chunk-upload capability map and assemble responses are written as explicit maps with camelCase keys, overriding the app-wide snake_case strategy. That shape is the CLI's contract, not ours.
- **The capability response is load-bearing.** `release_files` must stay in `accept`, or the CLI skips the chunked/artifact-bundle path and falls back to a legacy upload that fails. `url` must stay a bare path so the CLI resolves it against its own `--url`, not against a public URL that a client on a different network can't reach.
- **`{org}` is accepted and ignored everywhere** (single tenant, ADR-0004). The legacy per-project assemble path is still served because some CLI versions use it.
- **Assembly is synchronous.** It concatenates the staged chunks, verifies the SHA-1, unzips, and stores one artifact row per manifest entry keyed by `(debug_id, type)`. It answers `ok`, `not_found` with the missing chunks, or `error`, and the CLI re-uploads whatever is reported missing.
- **Bundles are deduped by checksum.** An already-known bundle returns early, because staged chunks are gone after assembly and the CLI probes to skip re-uploads.
- **Tolerate CLI version drift.** Manifest headers are looked up case-insensitively, because CLI versions differ in casing. A source bundle may be prefixed with an 8-byte `SYSB` header, which is skipped before unzipping.
- **Only `source_map` / `minified_source` entries that carry a debug ID are stored.** Other types are skipped. Debug IDs are normalized to lowercase dashed UUIDs by both upload and symbolication.
- **One file entry may be up to 256 MiB.** A file can be a whole app's vendored bundle map, so the limit is generous but bounded. Multipart limits allow 8 MiB chunks, 64 per request, and a 32 MiB request cap (`max-file-size: 9MB`, `max-request-size: 34MB`). The number of chunks the CLI is told is read from `server.tomcat.max-part-count`, because Tomcat enforces that setting and its own default is 50.
- **`releases new/finalize` are create-if-absent upserts.** Outpost tracks no release lifecycle; the endpoints exist so existing CI recipes keep working. Legacy release-file and dif uploads are intentionally absent (404).
- **Re-symbolication runs after commit.** `BundleAssembledEvent` is published inside the assemble transaction, and listeners run after commit so they see the new bundle.

## Consequences

- A sentry-cli upgrade that changes its probing can break uploads without any code change here. The integration tests are the only guard.

# Handoff

Updated 2026-12-22. Load the `rust-anything` skill, then read [MAP.md](MAP.md) and [DECISIONS.md](DECISIONS.md).

- **Where it stands:** the front door passes 567 of 567 recorded requests, all answered by Java. Fallback rate 100%.
- **Next:** wave 0, starting with `config/`, `logging/` and `db/`: settings, the connection pool, the migrator and the static files.
- **Check a change:** [recording/README.md](recording/README.md).
- **Before the measurement of ADR-002:** `server/scripts/ingest-readiness/harness.py` has to report container memory, because it reads the JVM heap.
- **Not built yet:** the mode that aims the Java tests at the Rust server, and the recorders for pure functions (ADR-006). Fingerprints need theirs before wave 2.
- `rust-anything obligations` does not recognise Spring's routes. Use `recording/routes.py`.

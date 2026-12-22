# Decisions of the Rust port

The source of truth for the port. Numbered in order, never renumbered; a changed decision gets a new entry that supersedes the old one. `ADR-0NN` here is the port's own series. The product's ADRs are in `docs/adr/` (four digits) and still apply to the Rust server unless an entry here says otherwise.

## ADR-001: Port only the server
Status: accepted (2026-12-22)
Context: `server/` is 21,107 lines of Java in 221 files. The Angular UI and the TUI are another 55,000 lines of TypeScript that run in a browser and in Node.
Decision: The port covers `server/`. The Rust binary serves the existing Angular bundle. The TUI, `site/` and `demo/` stay as they are.
Consequences: `ui/src/app/core/models.ts` stays the wire contract. `server/scripts/ingest-readiness/` stays Java: it is a load generator, not part of the product, and it measures both servers.

## ADR-002: Lower memory and one small binary, with ingest at least as fast
Status: accepted (2026-12-22)
Context: Outpost and PostgreSQL together peak at 278 MB idle, and a 512 MB Outpost has little memory to spare under heavy load. PostgreSQL's index writes limit sustained ingest at 12 to 18 million events, so a faster server cannot raise that much.
Decision: Success is lower memory, a smaller artifact without a JVM, and ingest throughput no lower than Java's on `server/scripts/ingest-readiness`.
Consequences: Memory and throughput are measured after the ingest wave, before the query wave starts. If the gain is too small, the port can stop there.

## ADR-003: A drop-in upgrade that can be undone
Status: accepted (2026-12-22)
Context: Installations hold data that cannot be rebuilt, and operators upgrade by changing an image tag.
Decision: The Rust server runs on an existing database, and the Java server of the same Outpost Version can run on that database afterwards. The schema and its migration history, password hashes, sessions, API Tokens, `OUTPOST_*` variables and `jdbc:` URLs keep working. Issue fingerprints are byte-identical.
Consequences: No schema change belongs to the port. Spring and JVM settings (`SERVER_*`, `SPRING_*`, `JAVA_TOOL_OPTIONS`) stop working, which the upgrade guide must say. A fingerprint difference is a blocker, never a known difference.

## ADR-004: What must match exactly
Status: accepted (2026-12-22)
Context: The UI, the TUI, Sentry SDKs, `sentry-cli` and MCP clients read these responses.
Decision: Status codes, JSON values and Outpost's own error messages match exactly. JSON key order, timestamps, generated ids and the bodies of Spring's default error page may differ. Metrics keep Outpost's own names and labels and lose the JVM's.
Consequences: Recordings normalize key order, timestamps and ids only. Error bodies stay in exact mode; the ones Spring writes are listed one by one as accepted.

## ADR-005: A long-lived branch, Java ships until the cutover
Status: accepted (2026-12-22)
Context: `server/` had 108 commits between 20 November and 22 December 2026.
Decision: The port lives on `rust-port`, which merges `main` at every checkpoint. There is no freeze until the final wave. The port stops for the owner's approval after each wave.
Consequences: A change to ported Java behaviour has to be ported again. `rust-anything map` and `rust-anything app drift` find those at each merge.

## ADR-006: Three kinds of proof
Status: accepted (2026-12-22)
Context: Spring runs through 12 of the 14 units, so rust-anything cannot bridge and gate them one by one. A trial recorded 11 HTTP requests from the Java server and replayed 11 of 11, but its recorder sends fixed request bodies. Outpost replaces an event time older than 30 days with the time of receipt, so recorded telemetry cannot cover behaviour that depends on recent timestamps.
Decision:
1. **HTTP recordings** (`rust-anything app record` and `replay`) for every route, starting from a prepared database with a fixed signing secret and a pre-made session.
2. **The existing Java tests, aimed at the Rust binary**, for behaviour relative to now. 26 test classes (229 test methods) use HTTP and otherwise only the database, users and partitions.
3. **Function recordings** for pure code: fingerprints, culprit, frame identity, source map lookup, parsers.
Consequences: Tests that call Java services directly do not transfer. Their behaviour needs a recording or a Rust test, listed per unit.

## ADR-007: Libraries
Status: accepted (2026-12-22)
Context: [research/](research/) compared the candidates against the Java server's behaviour, mostly by running both.
Decision:
- **HTTP:** `axum` on `hyper`, with our own accept loop, connection limit, timeouts and extractors.
- **Database:** `tokio-postgres` with `deadpool-postgres` behind our own pool module, which retries for 30 seconds as Hikari does. Pool size stays 10. `query_typed` by default, `unnest` for batches, COPY for Log Records.
- **Migrations:** our own migrator that reads and writes Flyway's history table.
- **JSON input from SDKs:** our own small parser and writer. `serde_json` rejects input that Jackson accepts, and those Events would be lost.
- **Source maps:** a port of the Java consumer. The crates give different answers.
- **Metrics:** our own atomics exported through `prometheus`. **Schedulers:** `tokio` tasks.
- **Self-monitoring:** the `sentry` crate with our own request middleware.
Consequences: SQL text may change where speed needs it, listed per unit. Regexes that touch fingerprints become hand-written scanners.

## ADR-008: Java's faults are fixed in Java, not in the port
Status: accepted (2026-12-22)
Context: The studies found faults in the Java server, such as malformed cursors that answer 500 and uploads that fail above 50 parts although 64 are advertised. Fixing them only in Rust makes every comparison noisy.
Decision: The port copies what Java does. A fault worth fixing is fixed on `main` first, and reaches the port with the next merge. Events that Java drops on odd input stay dropped until the cutover.
Consequences: The recordings need no list of intended differences for faults.

## ADR-009: Accidental behaviour is not ported
Status: accepted (2026-12-22)
Context: Some behaviour comes from a library default and nobody designed it.
Decision: The Rust server does not support YAML bodies on JSON routes, UTF-16, UTF-32 or overlong UTF-8 bodies, or non-ASCII digits in numbers. It accepts form-encoded envelopes and underscores in `Host`, which Java refuses. Hex ids and epoch-millisecond times keep working.
Consequences: Each is an accepted difference from ADR-004.

## ADR-010: Limits without a heap
Status: accepted (2026-12-22)
Context: The connection limit (ADR-0063) and the telemetry that workers hold (ADR-0021) are each a sixteenth of the JVM's heap, which defaults to a quarter of the container's memory.
Decision: Both start at the values Java has today, computed from the container's memory limit. `OUTPOST_MAX_CONNECTIONS` replaces `SERVER_TOMCAT_MAX_CONNECTIONS`. JSON bodies are capped at 16 MiB, and a live tail reader that falls too far behind is disconnected.
Consequences: The measurement of ADR-002 compares equal limits. They are set anew afterwards. `harness.py` has to report container memory for both servers, because it reads the JVM heap today.

## ADR-011: Outbound requests
Status: accepted (2026-12-22)
Context: Uptime Monitors must not open false Incidents after the upgrade. `rustls` refuses some servers that Java accepts: old TLS 1.2 ciphers and self-signed certificates that are their own CA.
Decision: `reqwest` with OpenSSL and our own redirect loop that follows Java's rules. One address per host, no proxy support. `SSL_CERT_FILE` and `SSL_CERT_DIR` add private CAs. New failed Uptime Checks store plain messages (`connection refused`) instead of Java class names. The `User-Agent` becomes `Outpost/<version>`.
Consequences: Certificates that only carry a `CN` stop working. OpenSSL has to be tested through `reqwest` on Linux first. The error text and the `User-Agent` are accepted differences.

## ADR-012: Metric names and logs
Status: accepted (2026-12-22)
Context: `http_server_requests_seconds` and `hikaricp_connections` are documented, and dashboards may use them.
Decision: Keep `http_server_requests_seconds` and the `hikaricp_connections*` names. Drop `jvm_*`, `tomcat_*`, `logback_*` and `/actuator/metrics`. Log lines keep time, level and logger in place. `OUTPOST_LOG_LEVEL` sets the level.
Consequences: The pool's metrics carry the name of a library that is gone.

## ADR-013: The MCP Surface is hand-written
Status: accepted (2026-12-22)
Context: `rmcp` needs overrides to match Java's status codes and messages, and had three major versions in five months. Sessions live in memory, so a server swap breaks connected clients that must present one.
Decision: A stateless endpoint for the protocol versions Java speaks today, answering with JSON. It issues a session id and does not check it, so clients survive a swap in both directions. Protocol `2026-07-28` and an `Origin` check wait until after the cutover.
Consequences: JSON instead of SSE and 405 on GET are accepted differences. This does not change ADR-0016: the Tools stay in the same process.

## ADR-014: Migrations and switching back
Status: accepted (2026-12-22)
Context: ADR-0042 and the upgrade guide say downgrades are unsupported.
Decision: Migration numbers are assigned on `main` only. Switching back is promised only between the Rust and Java servers of the same Outpost Version, never with both running at once.
Consequences: The upgrade guide needs a paragraph on it at the cutover.

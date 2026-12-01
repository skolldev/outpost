# Server conventions

Spring Boot 4, Java 25, servlet MVC. Plain JDBC — **no ORM, no Bean
Validation**; SQL is written inline with `JdbcClient`.

## Code style

- Tabs for indentation. Records over classes.
- **No comments, Javadoc included** (ADR-0031). Put a "why" in a name, a
  test, or an ADR (`docs/adr/0019`–`0030` hold the backend's decisions), and
  file an issue instead of excusing a shortcut. `./gradlew check` enforces this
  with a per-file ratchet (`config/comment-baseline.txt`). After deleting
  comments, run `./gradlew updateCommentBaseline`. `/delete-comment` sweeps
  a package.
- DTOs are `record`s declared inside the controller that uses them. Where a
  second production consumer appears — the MCP Surface's Tools read the same
  data as the UI — the records move to the service that owns the statements
  producing them, and both callers import from there. See
  `uptime/UptimeStatusService`. The alternative is a copy of the SQL or a Tool
  injecting a `@RestController`, and both are worse.

## Database

- Postgres + Flyway. New tables = next `V<N>__<name>.sql` in
  `src/main/resources/db/migration/`. Conventions: `bigint GENERATED ALWAYS AS
  IDENTITY PRIMARY KEY`, `timestamptz NOT NULL DEFAULT now()`, FK `ON DELETE
  CASCADE`, `CHECK` constraints for enum-like columns, explicit indexes.
- High-volume time-series tables (`event`, `log_record`, `txn`, `span`) are
  weekly range-partitioned; partitions are created at runtime by
  `db/PartitionManager` — a new partitioned table must be added to
  `PartitionManager.TABLES`. Partitioned tables are **not** FK-cascaded from
  `project` (see `ProjectController.delete`). Low-volume tables stay plain.

## Controllers / API

- Exemplar: `query/ProjectController.java`. Pattern: `@RestController` under
  `/api/internal/...`, constructor-injected `JdbcClient`, inline SQL, manual
  validation returning `ResponseEntity.badRequest().body(Map.of("detail", ...))`.
- Auth: `/api/internal/**` requires a session (free via `SecurityConfig`);
  admin-only mutations get `@PreAuthorize("hasRole('ADMIN')")` per method or
  class. Ingest (`/api/{projectId}/**`) self-authenticates by DSN key;
  `/api/0/**` uses bearer-token scopes.
- Environments and releases are auto-created on ingest (upserts in
  `pipeline/TelemetryOrigins`, called by each store), not managed via admin
  endpoints.

## Background work

- **No `@EnableScheduling` / `@Scheduled` anywhere — by design.** Long-running
  or periodic work is a `SmartLifecycle` component owning its executors:
  `pipeline/IngestWorkers` (worker threads), `pipeline/LogTail` (heartbeat),
  `uptime/UptimeScheduler` (poll loop + virtual-thread fan-out). Follow that
  pattern; wrap periodic bodies in try/catch so a DB hiccup can't kill the loop.
- Single-instance deployment is assumed — no cross-replica coordination beyond
  the advisory lock in `PartitionManager`.

## Integration tests

- Exemplar: `query/TraceQueryIntegrationTest.java`. Pattern: `@SpringBootTest`
  RANDOM_PORT + `@Import(TestcontainersConfiguration.class)`, admin
  credentials via `outpost.admin.email/password` test properties, a `login()`
  helper capturing the session cookie, delete-all seeding in `@BeforeEach`.
- Every distinct `@SpringBootTest` annotation starts its own application and
  its own Postgres. Copy the exemplar's annotation exactly, properties in the
  same order, so the class joins the context most classes share; add a
  property only when the test is about that setting. Settings every test wants
  live in `src/test/resources/config/application.properties` (public URL, a
  50 ms ingest linger, a 1 ms notification backoff).
- Query-plan tests read one seeded dataset:
  `GuardDataset.seedUnlessUnwrittenSinceLastSeed` seeds only when something
  has written to the database since the last seed. A test that writes pays for
  the next class's reseed, so keep `*PerformanceTest` classes read-only.
- Gotchas learned the hard way:
  - `RestTemplate`'s default request factory cannot send PATCH — set
    `JdkClientHttpRequestFactory`.
  - Endpoints returning JSON arrays can't be read into `Map.class`.
  - Background schedulers run during tests: seed rows so they aren't "due"
    (e.g. future `next_check_at`) unless the test targets the scheduler.
  - For outbound-HTTP behavior, stand up `com.sun.net.httpserver.HttpServer`
    on an ephemeral port (see `uptime/UptimeIntegrationTest`).
  - Test classes run in parallel JVMs (`maxParallelForks`), each with its own
    Postgres. A directory or fixed port a context claims must be its own: name
    spool directories per context (`build/test-spool/<name>`).
  - The Gradle build cache is on, so `test` is skipped when its inputs are
    unchanged; `./gradlew test --rerun` forces a run. A test that reads a file
    outside the classpath must declare it as a `test` input in `build.gradle`,
    as `TestcontainersConfigurationTest` does for `docker-compose.yml`.

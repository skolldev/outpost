# Server conventions

Spring Boot 4, Java 25, servlet MVC. Plain JDBC — **no ORM, no Bean
Validation**; SQL is written inline with `JdbcClient`.

## Decisions by package

Read a package's ADRs (`docs/adr/`) before proposing a change to its shape;
a ticket can predate them.

- `ingest/`, `pipeline/`: 0021 (spool, batch limits), 0046 (OTLP logs), 0055 (OTLP spans), 0022 (partitions, dedupe),
  0024 (txn/span model), 0023 (grouping), 0054 (attribute key catalog)
- `artifacts/`, `symbolication/`: 0019, 0023
- `auth/`: 0020, 0017, 0044, 0040, 0041, 0058
- `notifications/`: 0025
- `query/` (controllers, MCP Tools, agent API): 0026, 0014, 0015, 0028, 0016,
  0027, 0039, 0048, 0049, 0053, 0054, 0056, 0058
- `uptime/`: 0029
- `config/`: 0063 (open connections)
- `retention/`: 0030
- `selfmonitoring/`: 0061 (an `ERROR` log line becomes an Issue; never log telemetry, emails or secrets)

## Code style

- Tabs for indentation.
- **No comments, Javadoc included** (ADR-0031). Put a "why" in a name, a
  test, or an ADR, and
  file an issue instead of excusing a shortcut. `./gradlew check` enforces this
  with a per-file ratchet (`config/comment-baseline.txt`). After deleting
  comments, run `./gradlew updateCommentBaseline`. `/delete-comment` sweeps
  a package.
- When a type is a record, and where DTO records live: `CODING_STANDARDS.md`.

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
  `/api/0/**` and `/api/tui/**` use bearer-token scopes.
- Environments and releases are auto-created on ingest (upserts in
  `pipeline/TelemetryOrigins`, called by each store), not managed via admin
  endpoints.

## Background work

- **No `@EnableScheduling` / `@Scheduled` anywhere — by design.** Long-running
  or periodic work is a `SmartLifecycle` component owning its executors:
  `ingest/IngestWorkers` (worker threads), `pipeline/LogTail` (heartbeat),
  `uptime/UptimeScheduler` (poll loop + virtual-thread fan-out). Follow that
  pattern; wrap periodic bodies in try/catch so a DB hiccup can't kill the loop.
- Single-instance deployment is assumed — no cross-replica coordination beyond
  the advisory lock in `PartitionManager`.

## Integration tests

- Exemplar: `query/TraceQueryIntegrationTest.java`. Pattern: `@SpringBootTest`
  RANDOM_PORT + `@Import(TestcontainersConfiguration.class)`, admin
  credentials via `outpost.admin.email/password` test properties, delete-all
  seeding in `@BeforeEach`. Sign in with `support/TestSessions.login` (returns
  the session cookie); seed other Outpost Users with `UserService.create`.
- If clearing a shared table (such as `project`) in `@BeforeEach` would break
  other classes in the same shared context, don't delete-all. Give the
  test's rows a unique per-test suffix (slug, name) and assert only on those.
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
  Those classes run with `webEnvironment = NONE`; a `RANDOM_PORT` class is
  another context with its own Postgres, so it seeds its own copy there.
- Gotchas learned the hard way:
  - Call the app over HTTP with `support/HttpTestClient`: it sends PATCH and
    returns 4xx/5xx responses instead of throwing.
  - Endpoints returning JSON arrays can't be read into `Map.class`.
  - Background schedulers run during tests: seed rows so they aren't "due"
    (e.g. future `next_check_at`) unless the test targets the scheduler.
  - For outbound-HTTP behavior, stand up `com.sun.net.httpserver.HttpServer`
    on an ephemeral port (see `uptime/UptimeIntegrationTest`).
  - Tests run with the JVM at UTC+14 (`user.timezone` in `build.gradle`), and
    database sessions follow the JVM, so a day boundary built in the session
    zone fails at any hour. Fix the query to build it in UTC. That zone has
    no DST, so tests miss a calendar "day" that is 23 or 25 hours long;
    `calendarIntervalCheck` (part of `check`) flags that SQL instead.
  - Test classes run in parallel JVMs (`maxParallelForks`), each with its own
    Postgres. A directory or fixed port a context claims must be its own: name
    spool directories per context (`build/test-spool/<name>`).
  - The Gradle build cache is on, so `test` is skipped when its inputs are
    unchanged; `./gradlew test --rerun` forces a run. A test that reads a file
    outside the classpath must declare it as a `test` input in `build.gradle`,
    as `TestcontainersConfigurationTest` does for `docker-compose.yml`.

## Mutation testing

Once `./gradlew test` is green on a change under `src/main/java` or
`src/test/java`, and the review's fixes are in, run the `mutation-tester` agent once on the
diff (by hand: `scripts/mutate-diff.sh`). It mutates the methods the diff
touched, and for a changed field or constant the methods that use it. Kill
every **gap** and **uncovered** mutant on a changed line (a line that uses a
changed field or constant counts), and anywhere in a method you changed only
by deleting lines, by adding the missing test or
assertion, or argue in the PR body why the mutant is equivalent. Check that
the killing test it names for each changed line is the one you meant to pin
it. Then run the `mutation-testing-feedback` skill to log your field report.

The rest of the scope (older code in a method you touched, or a whole class
when the change touched its header, a record component or a removed method,
or changed only tests) is a baseline question, not yours to close. What the
class's baseline lists is exempt. Hand the user the rest and ask whether to
baseline the class with `/mutation-baseline`. Name the class to the agent
when a changed test is not named after the class it pins. ADR-0047 has the
harness decisions.

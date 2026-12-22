# Database stack for the Rust port

Researched 22 December 2026 against `server/` at 7dbe2527, PostgreSQL 17.12, Flyway 12.11.0, pgjdbc 42.7.14 and HikariCP 7.1.0 (the versions in `server/build/libs/outpost.jar`). "Measured" and "tested" mean a throwaway program run for this report. Java paths are relative to `server/src/main/java/dev/outpost/`.

## 1. Recommendation

1. **Driver: `tokio-postgres` 0.7.19.** Its `query_typed` declares parameter types and uses the unnamed statement in one round trip, which is closest to what pgjdbc does. It also has pipelining, binary COPY and cancel tokens.
2. **Pool: `deadpool-postgres` 0.15 behind a small module of our own.** That module adds what deadpool lacks and HikariCP has: waiting up to 30 s for a database that is down, a maximum connection age, and `TimeZone=UTC` on every connection.
3. **Migrations: our own migrator, about 150 lines, writing Flyway's own table.** It is required. Neither sqlx nor refinery can read or write `flyway_schema_history` (section 3).
4. **Statements:** `query_typed` by default. Use `prepare_cached` only for fixed SQL on hot paths, never for generated SQL and never for the duplicate probe.
5. **Batches:** replace the two `batchUpdate` inserts with one `INSERT ... SELECT FROM unnest(...)`. Keep binary COPY for logs.
6. **TLS: `tokio-postgres-rustls`** with our own certificate modes, because `tokio-postgres` has no `verify-ca` or `verify-full`.

sqlx 0.9.1 is a workable second choice and equally fast with `unnest`. It loses on its statement cache (trap 2), on two round trips for an uncached statement, and because its best features (checked macros, migrator) don't fit SQL built at run time and Flyway's table.

## 2. Comparison

### Drivers

| | pgjdbc today | tokio-postgres 0.7.19 | sqlx 0.9.1 |
|---|---|---|---|
| Parameter types | Declared from the Java type; `Timestamp` and null left to the server [J1] | `query`: inferred by the server, and a different Rust type is an error. `query_typed`: declared [T1] | Declared from the Rust type [S1] |
| Statement reuse | Unnamed for 4 executions, named from the 5th [J2] | `query(&str)` prepares every time; `query_typed` unnamed; caching is the pool's job | Named from the first use, 100 per connection [S2] |
| Batch in one round trip | Yes | Yes, by polling futures together [T2] | No API found; needs `unnest` |
| Binary COPY in | Yes | Yes (tested) | Yes, raw bytes [S3] |
| Session time zone | JVM zone [J3] | Server default | Always UTC [S4] |
| `sslmode` | All six | `disable`, `prefer`, `require` [T3] | Parses six; `allow` is treated as `disable` [S5] |
| SQL built at run time | Plain string | Plain string | Must be wrapped in `AssertSqlSafe` [S6] |
| Recovers from "cached plan must not change result type" | Yes, outside a failed transaction [J4] | No code for it found in tokio-postgres or deadpool-postgres | Yes, outside a transaction |

### Pools (defaults)

| | HikariCP 7.1 [H1] | deadpool-postgres 0.15 | bb8 0.9.1 [B1] | sqlx pool [S7] |
|---|---|---|---|---|
| Size | 10 | CPU count x 2 [D1] | 10 | 10 |
| Wait for a connection | 30 s | No limit [D1] | 30 s | 30 s |
| Borrow while the database is down (tested) | Fails after the full 30 s | **Fails after 0.3 ms** | Retries until the timeout | Retries until the timeout, for "connection refused" and transient errors only [S8] |
| Maximum age / idle | 30 min / 10 min | None / none | 30 min / 10 min | 30 min / 10 min |
| Check on borrow | If unused for 500 ms | Closed flag, or a query with `Verified` [D2] | Query, every time | Ping, every time |
| Statement cache | In the driver, 256 | Yes, **no upper bound** [D3] | None in `bb8-postgres` | In the driver, 100 |

`bb8` has Hikari's numbers already but would need its own statement cache. Both choices need about the same amount of code; deadpool's missing parts are the simpler ones to write.

### Migrators

| | Table | Checksum | Reads Flyway's history |
|---|---|---|---|
| Flyway | `flyway_schema_history` | CRC-32 of the lines, signed 32-bit | yes |
| sqlx | `_sqlx_migrations`, fixed columns, name configurable [S9] | SHA-384 of the file [S10] | no |
| refinery 0.10 | `refinery_schema_history`: version, name, applied_on, checksum [R1] | SipHash-1-3 of name, version and SQL | no |
| Own | Flyway's | Flyway's | yes (tested) |

### Batch insert, measured

500 or 5,000 events with 1 KB of JSON into `event` with all its indexes, one transaction per batch, one connection. Docker Desktop on macOS, so round trips are slower than on Linux, and other work ran on the machine. Two runs each; the lower one is shown.

| Rows/s | 50 per batch | 500 per batch | 5,000 per batch |
|---|---:|---:|---:|
| pgjdbc `batchUpdate` (today) | 18,800 | 21,200 | 21,400 |
| tokio-postgres, pipelined | 15,600 | 16,600 | 15,600 |
| tokio-postgres, `unnest` | 18,500 | 28,300 | 31,500 |
| sqlx, `unnest` | 20,000 | 30,000 | 31,600 |
| Either crate, one `await` per row | 4,800 to 5,300 | 3,500 to 3,700 | 3,400 to 3,700 |

A direct translation of `batchUpdate` is therefore 4 to 6 times slower, and even pipelining is 17 to 27% slower: `tokio-postgres` sends a Sync with every execution [T4]. This is not the full ingest benchmark; `server/scripts/ingest-readiness` decides (ADR-002).

## 3. Flyway compatibility

**The migrations are easy to run.** There are 34 files, V1 to V34, LF line endings, no BOM. None uses `${` placeholders, `CONCURRENTLY` (only in comments), COPY data, callbacks, repeatable files or `.conf` files. All run inside a transaction. V34 is a `DO` block, so a splitter on `;` would break it: send each file whole through `batch_execute`.

**Table layout** (from a database Flyway created; source [F1]):

```sql
CREATE TABLE "public"."flyway_schema_history" (
  "installed_rank" INT NOT NULL, "version" VARCHAR(50), "description" VARCHAR(200) NOT NULL,
  "type" VARCHAR(20) NOT NULL, "script" VARCHAR(1000) NOT NULL, "checksum" INTEGER,
  "installed_by" VARCHAR(100) NOT NULL, "installed_on" TIMESTAMP NOT NULL DEFAULT now(),
  "execution_time" INTEGER NOT NULL, "success" BOOLEAN NOT NULL);
ALTER TABLE ... ADD CONSTRAINT "flyway_schema_history_pk" PRIMARY KEY ("installed_rank");
CREATE INDEX "flyway_schema_history_s_idx" ON ... ("success");
```

- **Row values:** `version` `34`; `description` is the file name part with `_` replaced by spaces; `type` `SQL`; `script` is the file name; `installed_by` is `current_user`; `execution_time` in ms.
- **Rank:** the last row's rank plus 1, starting at 1 [F2].
- **Checksum:** decode as UTF-8, drop a BOM, split into lines, run CRC-32 over the lines without their line endings, store as a signed integer [F3]. A reimplementation matched all 34 stored values.
- **Lock:** `pg_try_advisory_xact_lock(77431708279161 + javaHash('"schema"."flyway_schema_history"'))`, retried every second, 50 times [F4]. For `public` the key is `77433833903597`, seen in the server log. Tested: Flyway waits while another session holds that key. Flyway holds the lock on one connection and migrates on a second one; one transaction for both is fine for us.
- **Schema:** the connection's current schema. With `?currentSchema=outpost_app` on an empty database, Flyway creates the schema and adds a row with rank 0, null version and type `SCHEMA` (tested). The migrator must accept that row.
- **Validation:** Spring Boot leaves `validate-on-migrate` on and ignores only `*:future` [F5], and Outpost sets no Flyway property (`application.yaml`).

**Both directions work.** A 60-line Rust migrator ran all 34 files on an empty database. `pg_dump -s` and the history (except times) were identical to Flyway's, and Flyway then reported nothing to do. Rust also accepted Flyway's database, and Flyway continued after Rust had stopped at V20.

**What Java's Flyway does with other rows** (all tested by starting Flyway on them):

| Row written by the Rust side | Java server |
|---|---|
| V35 while Java knows up to V34 | Starts, with a warning |
| V35 marked failed, Java knows up to V34 | Starts, with a warning |
| V35, and Java has V36 but no V35 | **Refuses to start** |
| V36, and Java still has V35 to apply | **Refuses to start** |
| V35 with other content than Java's V35 | **Refuses to start** |
| Any `type` other than Flyway's own, such as `RUST` | **Refuses to start** |
| A row without a version, such as a marker | **Refuses to start** |
| `phase1_domain` instead of `phase1 domain` | **Refuses to start** |
| Null checksum, other script name, gap in the ranks, extra nullable column, extra tables | Starts |
| No history table, but other tables | **Refuses to start** |

The Rust migrator should apply the same rules, so that a database one server refuses is refused by the other too. ADR-003 of the port ("no schema change belongs to the port") keeps all of this quiet as long as both servers embed the same directory, `server/src/main/resources/db/migration`.

## 4. `jdbc:` URLs

The site documents only `jdbc:postgresql://host:5432/outpost` plus the two credentials (`site/src/content/docs/docs/reference/configuration.md:20-36`) and shows no URL parameter. It does recommend managed databases (`.../guides/running/deploy-kubernetes.mdx:19-20`), so TLS parameters are likely in use.

`tokio-postgres` cannot parse these URLs: the prefix is wrong and an unknown parameter is an error [T5]. We need a parser of our own that follows `Driver.parseURL` [J5].

| Accept | Detail |
|---|---|
| `//host:port/db`, `//host/db`, `//h1:p1,h2:p2/db`, `//[::1]/db` | Port 5432 by default; hosts tried in order (tested) |
| `//host/` and `jdbc:postgresql:db` | Empty name means a database named after the user (tested); second form means localhost |
| `//host` without `/` | pgjdbc rejects it (tested); reject it with a clear message |
| `user`, `password` | **Win over `OUTPOST_DB_USER` and `OUTPOST_DB_PASSWORD`** (tested) |
| `sslmode` | Default `prefer`. `prefer` and `require` do not verify the certificate; `verify-ca` and `verify-full` do [J6] |
| `ssl=true` | Means `verify-full` when `sslmode` is absent [J6] |
| `sslrootcert`, `sslcert`, `sslkey`, `sslpassword` | Default root file `~/.postgresql/root.crt`; verifying without it fails [J7]. Java's default key is DER PKCS#8 (`.pk8`) |
| `sslfactory=org.postgresql.ssl.DefaultJavaSSLFactory` | Means the JVM's trust store; map to the system's or bundled roots |
| `currentSchema` | `search_path` |
| `options`, `ApplicationName` | Pass on; the default name is `PostgreSQL JDBC Driver` |
| `connectTimeout` (10 s), `socketTimeout`, `tcpKeepAlive`, `targetServerType` | Map |
| `prepareThreshold=0` | Probably set for PgBouncer (my assumption). Honour it as "never use named statements" |
| `reWriteBatchedInserts`, `defaultRowFetchSize`, `stringtype`, `binaryTransfer`, `loggerLevel` and the like | Ignore, with one log line |
| Anything unknown | pgjdbc ignores it (tested); warn, don't fail. Never log the URL: it can hold a password |
| `service`, `.pgpass`, GSS or Kerberos, `socketFactory` | Refuse with a message, unless the owner wants them |

## 5. Semantic traps

Ordered by how much damage they do.

1. **A database restart drops telemetry that Java keeps.** `pipeline/PoisonIsolation.java:33-61` retries a failed batch row by row and drops each row that fails again. In Java every attempt waits up to 30 s for a connection, so a short restart is usually survived. deadpool fails in 0.3 ms, so by calculation 500 rows would be dropped in well under a second (I did not run this end to end). The pool module must retry connecting until a 30 s deadline.

2. **The duplicate probe plan problem exists in both crates.** `pipeline/EventStore.java:44-49, 253-266`, ADR-0022, section 8 of `docs/performance/ingest-readiness-2026-12-20.md`. PostgreSQL plans the first five executions with their values, then may keep one generic plan [P1]. Reproduced with 500 probes and 45,000 rows in a partition that was analyzed while empty:

   | | ms per probe batch |
   |---|---:|
   | tokio-postgres, cached statement | 1,205 |
   | sqlx, default | 1,215 |
   | sqlx, `.persistent(false)`, same SQL cached earlier | 1,214 |
   | tokio-postgres `query_typed` | 2 |
   | Cached statement with `SET LOCAL plan_cache_mode = force_custom_plan` | 2.5 |

   `query_typed` makes both `SET LOCAL` round trips unnecessary and covers batches under 50 too, at the cost of planning each time (about 0.4 ms, ADR-0022). `.persistent(false)` does not help once the SQL is in sqlx's cache, because the lookup uses the SQL text alone [S11].

3. **Plans become generic earlier than in Java.** pgjdbc runs four unnamed executions first, so a generic plan is possible from the 10th execution; a statement cached from its first use gets there at the 6th. This affects every filtered read whose best plan depends on its values, such as `query/IssueController.java:148-163`, `query/LogController.java:182` and `query/TransactionGroupController.java:194-262`. With `query_typed` they always get a custom plan. The query-plan tests explain each statement with its values (`server/src/test/java/dev/outpost/support/PlanFacts.java:21`), so they do not catch a bad generic plan.

4. **Transactions follow the thread in Java and must be passed explicitly in Rust.** `EventIssueLock.java:17-31`, `EventStore.java:133-157`, `PartitionManager.java:127-135` and `TelemetryOrigins.java:72-97` use whatever transaction is open. Taking a pool connection there instead compiles, and then `pg_advisory_xact_lock` is released at once, `FOR KEY SHARE` holds nothing and the temporary tables are missing. Make these functions take `&Transaction`. Nested templates join the outer transaction and its timeout (`retention/DataRetentionService.java:89-90`).

5. **Parameter types.** With server inference (`query`, `prepare`), these Java statements fail in `tokio-postgres` (all tested):

   | Statement | What happens |
   |---|---|
   | `make_interval(secs => ?)`, `uptime/UptimeScheduler.java:125`, `UptimeCheckService.java:73,81`, `auth/InvitationService.java:51`, `auth/PasswordResetService.java:37` | Inferred as `float8`; an integer is refused |
   | `::date - ?`, `uptime/UptimeStatusService.java:378` | Inferred as `date`, so the statement does not parse |
   | `unnest(?)`, `pipeline/TelemetryOrigins.java:51` | `function unnest(unknown) is not unique` |
   | `LIMIT ?` and `rn <= ?`, `query/LogAttributeSuggestions.java:60,67,102`, `query/ReleaseController.java:229,345,359`, `pipeline/EventStore.java:65,78` | Inferred as `int8`; an `i32` is refused |
   | `?::jsonb`, `pipeline/EventStore.java:40`, `query/LogAttributeFilter.java:55` and 7 more | Inferred as `jsonb`; a string is refused |

   Declaring the types with `query_typed` fixes them all without touching the SQL. Null needs a declared type too: Java sends it untyped [J1], as in `query/IssueController.java:256-264`.

6. **Reading columns is strict.** Java's `getLong` converts any number and turns NULL into 0; `tokio-postgres` refuses both, also `int4` read as `i64` (tested), and `Row::get` panics where `try_get` returns an error. Known cases: `sum(bigint)` is `numeric` in `query/LogAttributeSuggestions.java:86` and `query/ReleaseController.java:158,236`; a `LEFT JOIN` gives NULL to `getLong` in `query/LogAttributeSuggestions.java:37,69`. There are 125 `getLong`, `getInt` and `getDouble` calls to check. Ban `Row::get`.

7. **Batches need `unnest`** (section 2). `pipeline/EventStore.java:199`, `pipeline/TransactionStore.java:72,90,94`. `ON CONFLICT DO NOTHING` keeps its meaning, and one bad row still fails the whole batch as `PoisonIsolation` expects. The arrays copy the batch once more in memory, which counts against the heap limit of ADR-0021.

8. **Dropping a future does not stop the query.** Tested: after a 300 ms timeout on a 2 s query, the next query on that connection waited 1.7 s. Dropping an open transaction does roll back and release its locks (tested). Two consequences: a timeout must also cancel on the server, and code that has to finish, such as `pipeline/ProjectRemoval.java:50-75`, must not live in a request future that could be dropped when the client disconnects. I did not test axum's behaviour there.

9. **Timeouts are deadlines for the whole transaction.** Spring gives each statement the time that is left, rounded up to seconds, and fails before a statement when none is left [SP1]; pgjdbc then sends a cancel request. Users: `retention/DataRetentionService.java:64-67`, `db/PartitionManager.java:82-85`, `pipeline/ProjectRemoval.java:44-46`, `health/StorageProbe.java:47-49`, `health/SystemHealthController.java:126-128`, and one per statement in `query/ToolSupport.java:51-55`. Use `SET LOCAL statement_timeout` with the remaining time: the SQLSTATE is the same `57014` that `DataRetentionService.java:204-214` and `ToolSupport.java:42` look for (tested). Avoid `transaction_timeout`: it ends the session [P2], and reports `25P04` (tested).

10. **Generated SQL must not enter an unbounded cache.** Lists become `IN (?,?,...)` (`query/QuerySupport.java:14-24`, `uptime/UptimeStatusService.java:413-423`) and filters add clauses, so the number of distinct texts has no limit. deadpool's cache never evicts [D3]; pgjdbc's holds 256.

11. **`?` becomes `$n`.** Clauses are appended in many places (`query/KeysetPage.java:80-92`, `query/LogRecordFilter.java:40-48`, `query/TransactionFilter.java:67-92`, `query/IssueSearchTool.java:219`, which joins whole queries). Keep `?` in builders and number them once, at the end. No SQL uses `?` as an operator; `jsonb_exists` is used instead (`query/LogAttributeFilter.java:49`).

12. **COPY for logs.** `pipeline/LogRecordCopy.java:17-90` can keep its bytes. Tested with `tokio-postgres`: a duplicate key gives `23505`, and dropping the unfinished sink aborts the COPY; the connection is usable after both. Keep the check that all rows were copied (`pipeline/LogStore.java:73-76`) and the plain insert for one row (`LogStore.java:66-72`).

13. **Session time zone.** pgjdbc sends the JVM's zone; the container's is not set in the `Dockerfile`. Outpost's SQL is written to be independent of it (`calendarIntervalCheck` in `server/build.gradle`, tests at UTC+14), and the migrations name UTC where they need days (V19, V27), so UTC is safe. `tokio-postgres` sends no zone and would use the server's default. `flyway_schema_history.installed_on` has no zone and will hold a mix; nothing orders by it.

14. **Timestamps.** Java binds nanoseconds rounded to microseconds [J8]; `postgres-types` with chrono cuts them off. Ingest already cuts to microseconds (ADR-0022), so the event key is safe. Elsewhere, such as `pipeline/IssueAggregates.java:206`, the last digit can differ. Arrays of times travel as ISO text and are cast on the server (`EventStore.java:255`, `IssueAggregates.java:203`); binary `timestamptz[]` is simpler and equal.

15. **Error details.** Conflicts are told apart by constraint name inside the message (`query/ProjectController.java:145-160`). Use the error's constraint field instead: the text depends on `lc_messages`. Duplicate email is any `23505` (`auth/InvitationRedemptionController.java:75`), a deleted monitor is `23503` (`uptime/UptimeScheduler.java:204-209`). Logs may contain only the SQLSTATE (`pipeline/PayloadSafeFailure.java:19-28`); a database error's detail contains row values, so never log it with `{:?}`. NUL characters give `22021` and `\u0000` in JSON gives `22P05` (tested), which must keep going through `PoisonIsolation`.

16. **After-commit work.** `@TransactionalEventListener` runs re-symbolication and clears the source map cache only after `ArtifactBundleService.assemble` commits (`artifacts/ArtifactBundleService.java:69,130`, `symbolication/ResymbolicationJob.java:47`, `symbolication/ArtifactRepository.java:79`). Return the event from the transaction and publish it after `commit()`.

17. **Advisory locks.** Keep the keys, so that an overlap of old and new server stays safe: `727572057` (`db/PartitionManager.java:38`), `(727572058, hash)` (`pipeline/EventIssueLock.java:9`) and the pair in `notifications/NotificationService.java:232`. `hash` is Java's `Long.hashCode`: `(v ^ (v >>> 32))` as `i32`. These calls need `i32` twice.

18. **No streaming reads.** Nothing sets a fetch size, so Java holds each result in memory. `query` does the same. Source maps and bundles are read whole (`artifacts/ArtifactBundleService.java:83-96`). Streaming with `query_raw` would be an improvement, not a requirement.

19. **Self-monitoring wraps the driver.** With a DSN set, SQL runs through P6Spy to record spans, and server error details are switched off (`selfmonitoring/SelfMonitoringConfig.java:36-46`, `SelfMonitoringSwitch.java:19-23`). The pool module is the one place to add spans in Rust.

## 6. Pool behaviour to reproduce

- **Start without a database: exit.** The docs promise it (`site/src/content/docs/docs/guides/running/deploy-kubernetes.mdx:66-68`). Hikari gave up after 1.0 s (tested). Connect and migrate before opening the port.
- **Database lost while running: keep running.** Borrowing waits up to 30 s, then fails. `/readyz` fails, `/healthz` does not (`server/src/main/resources/application.yaml`, readiness group). The health page waits 5 s (`health/DatabaseProbe.java:19`).
- **After a restart, old connections must not reach a caller.** deadpool replaced a killed connection on the next borrow with both `Fast` and `Verified` (tested). A connection cut without notice is only found by `Verified` [D2]; check only when it was unused for 500 ms, as Hikari does.
- **Size 10.** Two ingest workers, the UI, uptime checks and notifications share it. Set it explicitly: deadpool's default follows the CPU count.
- **Holding a transaction while borrowing a second connection** can deadlock the pool. Java avoids it through trap 4's thread binding.

## 7. Not verified

- TLS against a real server, client certificates and PgBouncer: nothing was run. PgBouncer rejects unknown startup parameters such as `options` [PB1], so set `TimeZone` with a `SET` after connecting.
- Behaviour on PostgreSQL versions other than 17. The docs name no minimum.
- Which URL parameters operators really use.
- Memory use of the candidates, and full ingest throughput.
- Whether a load balancer or managed database closes idle connections before 30 minutes.

## 8. Decisions for the owner

1. **Who may add migrations until the cutover, and after it?** Proposal: one shared directory, numbers assigned on `main` only. After the cutover, Rust adds V35 and later; the last Java version still starts on such a database, but works only if the change is additive. How many versions back must that hold?
2. **What does "undo" promise in the docs?** ADR-0042 and the upgrade guide say downgrades are unsupported and a backup is the only way back. Switching to Java on the same Outpost Version needs its own paragraph.
3. **How strict is the URL parser?** Proposal: warn on ignored parameters, refuse `service`, Kerberos and custom socket factories.
4. **Certificate roots for `verify-full` without `sslrootcert`.** Java fails without `~/.postgresql/root.crt`. Proposal: keep that, and accept system roots only for `DefaultJavaSSLFactory`.
5. **`hikaricp_connections` is documented** (`site/src/content/docs/docs/reference/health-and-metrics.md:41-42`). ADR-004 drops JVM metrics. Drop it, or keep the name for existing dashboards?
6. **May SQL text change?** Batches need `unnest` to reach Java's speed, and the probe loses its `SET LOCAL`. Proposal: yes, for these, listed per unit.
7. **Pool size stays fixed at 10, or gets an `OUTPOST_DB_POOL_SIZE`?** Undocumented `SPRING_DATASOURCE_HIKARI_*` variables work today and stop working (ADR-003).

## Sources

- [J1] pgjdbc [`PgPreparedStatement.java`](https://github.com/pgjdbc/pgjdbc/blob/REL42.7.14/pgjdbc/src/main/java/org/postgresql/jdbc/PgPreparedStatement.java#L1483) lines 217-300, 1483-1530; Spring sends null as `Types.NULL` for PostgreSQL: [`StatementCreatorUtils.java`](https://github.com/spring-projects/spring-framework/blob/v7.1.0/spring-jdbc/src/main/java/org/springframework/jdbc/core/StatementCreatorUtils.java)
- [J2] pgjdbc [`PgStatement.java#L435`](https://github.com/pgjdbc/pgjdbc/blob/REL42.7.14/pgjdbc/src/main/java/org/postgresql/jdbc/PgStatement.java#L435); batches of two or more are named at once, `PgPreparedStatement.java#L1772`
- [J3] pgjdbc [`ConnectionFactoryImpl.java#L458`](https://github.com/pgjdbc/pgjdbc/blob/REL42.7.14/pgjdbc/src/main/java/org/postgresql/core/v3/ConnectionFactoryImpl.java#L458); tested: `Europe/Berlin` on this machine
- [J4] pgjdbc [`QueryExecutorBase.java#L455`](https://github.com/pgjdbc/pgjdbc/blob/REL42.7.14/pgjdbc/src/main/java/org/postgresql/core/QueryExecutorBase.java#L455); sqlx: `check_stale_plan` in [`executor.rs`](https://github.com/launchbadge/sqlx/blob/v0.9.1/sqlx-postgres/src/connection/executor.rs)
- [J5] pgjdbc [`Driver.java#L525`](https://github.com/pgjdbc/pgjdbc/blob/REL42.7.14/pgjdbc/src/main/java/org/postgresql/Driver.java#L525); names and defaults: [`PGProperty.java`](https://github.com/pgjdbc/pgjdbc/blob/REL42.7.14/pgjdbc/src/main/java/org/postgresql/PGProperty.java)
- [J6] pgjdbc [`SslMode.java`](https://github.com/pgjdbc/pgjdbc/blob/REL42.7.14/pgjdbc/src/main/java/org/postgresql/jdbc/SslMode.java)
- [J7] pgjdbc [`LibPQFactory.java#L157`](https://github.com/pgjdbc/pgjdbc/blob/REL42.7.14/pgjdbc/src/main/java/org/postgresql/ssl/LibPQFactory.java#L157)
- [J8] pgjdbc [`TimestampUtils.java#L857`](https://github.com/pgjdbc/pgjdbc/blob/REL42.7.14/pgjdbc/src/main/java/org/postgresql/jdbc/TimestampUtils.java#L857); [`postgres-types/src/chrono_04.rs`](https://github.com/rust-postgres/rust-postgres/blob/tokio-postgres-v0.7.19/postgres-types/src/chrono_04.rs)
- [T1] tokio-postgres [`query.rs#L62`](https://github.com/rust-postgres/rust-postgres/blob/tokio-postgres-v0.7.19/tokio-postgres/src/query.rs#L62)
- [T2] tokio-postgres [`lib.rs#L43`](https://github.com/rust-postgres/rust-postgres/blob/tokio-postgres-v0.7.19/tokio-postgres/src/lib.rs#L43)
- [T3] tokio-postgres [`config.rs#L46`](https://github.com/rust-postgres/rust-postgres/blob/tokio-postgres-v0.7.19/tokio-postgres/src/config.rs#L46); rustls: [tokio-postgres-rustls](https://github.com/jbg/tokio-postgres-rustls)
- [T4] tokio-postgres [`query.rs#L256`](https://github.com/rust-postgres/rust-postgres/blob/tokio-postgres-v0.7.19/tokio-postgres/src/query.rs#L256)
- [T5] tokio-postgres `UnknownOption` in [`config.rs`](https://github.com/rust-postgres/rust-postgres/blob/tokio-postgres-v0.7.19/tokio-postgres/src/config.rs)
- [S1] [S2] [S11] sqlx [`executor.rs#L20-L215`](https://github.com/launchbadge/sqlx/blob/v0.9.1/sqlx-postgres/src/connection/executor.rs#L187); capacity: [`options/mod.rs#L109`](https://github.com/launchbadge/sqlx/blob/v0.9.1/sqlx-postgres/src/options/mod.rs#L109)
- [S3] sqlx [`copy.rs#L34`](https://github.com/launchbadge/sqlx/blob/v0.9.1/sqlx-postgres/src/copy.rs#L34)
- [S4] sqlx [`establish.rs#L33`](https://github.com/launchbadge/sqlx/blob/v0.9.1/sqlx-postgres/src/connection/establish.rs#L33)
- [S5] sqlx [`tls.rs#L26`](https://github.com/launchbadge/sqlx/blob/v0.9.1/sqlx-postgres/src/connection/tls.rs#L26)
- [S6] sqlx [`sql_str.rs`](https://github.com/launchbadge/sqlx/blob/v0.9.1/sqlx-core/src/sql_str.rs)
- [S7] sqlx [`pool/options.rs#L151`](https://github.com/launchbadge/sqlx/blob/v0.9.1/sqlx-core/src/pool/options.rs#L151)
- [S8] sqlx [`pool/inner.rs#L391`](https://github.com/launchbadge/sqlx/blob/v0.9.1/sqlx-core/src/pool/inner.rs#L391)
- [S9] sqlx [`migrate.rs#L130`](https://github.com/launchbadge/sqlx/blob/v0.9.1/sqlx-postgres/src/migrate.rs#L130)
- [S10] sqlx [`migration.rs#L87`](https://github.com/launchbadge/sqlx/blob/v0.9.1/sqlx-core/src/migrate/migration.rs#L87)
- [D1] deadpool [`managed/config.rs`](https://github.com/deadpool-rs/deadpool/blob/deadpool-postgres-v0.15.0/crates/deadpool/src/managed/config.rs)
- [D2] deadpool-postgres [`config.rs#L301`](https://github.com/deadpool-rs/deadpool/blob/deadpool-postgres-v0.15.0/crates/deadpool-postgres/src/config.rs#L301)
- [D3] deadpool-postgres [`statement_cache.rs`](https://github.com/deadpool-rs/deadpool/blob/deadpool-postgres-v0.15.0/crates/deadpool-postgres/src/statement_cache.rs)
- [B1] bb8 [`api.rs`](https://github.com/djc/bb8/blob/v0.9.1/bb8/src/api.rs)
- [H1] HikariCP [`HikariConfig.java#L50`](https://github.com/brettwooldridge/HikariCP/blob/HikariCP-7.1.0/src/main/java/com/zaxxer/hikari/HikariConfig.java#L50), [`HikariPool.java#L62`](https://github.com/brettwooldridge/HikariCP/blob/HikariCP-7.1.0/src/main/java/com/zaxxer/hikari/pool/HikariPool.java#L62)
- [R1] refinery [`traits/mod.rs#L108`](https://github.com/rust-db/refinery/blob/v0.10.0/refinery_core/src/traits/mod.rs#L108)
- [F1] Flyway [`PostgreSQLDatabase.java#L58`](https://github.com/flyway/flyway/blob/flyway-12.11.0/flyway-database/flyway-database-postgresql/src/main/java/org/flywaydb/database/postgresql/PostgreSQLDatabase.java#L58)
- [F2] Flyway [`SchemaHistory.java#L231`](https://github.com/flyway/flyway/blob/flyway-12.11.0/flyway-core/src/main/java/org/flywaydb/core/internal/schemahistory/SchemaHistory.java#L231)
- [F3] Flyway [`ChecksumCalculator.java#L59`](https://github.com/flyway/flyway/blob/flyway-12.11.0/flyway-core/src/main/java/org/flywaydb/core/internal/resolver/ChecksumCalculator.java#L59)
- [F4] Flyway [`PostgreSQLAdvisoryLockTemplate.java#L38`](https://github.com/flyway/flyway/blob/flyway-12.11.0/flyway-database/flyway-database-postgresql/src/main/java/org/flywaydb/database/postgresql/PostgreSQLAdvisoryLockTemplate.java#L38), [`RetryStrategy.java#L35`](https://github.com/flyway/flyway/blob/flyway-12.11.0/flyway-core/src/main/java/org/flywaydb/core/internal/strategy/RetryStrategy.java#L35)
- [F5] Spring Boot [`FlywayProperties.java#L248`](https://github.com/spring-projects/spring-boot/blob/v4.2.0/module/spring-boot-flyway/src/main/java/org/springframework/boot/flyway/autoconfigure/FlywayProperties.java#L248)
- [SP1] Spring [`DataSourceUtils.java`](https://github.com/spring-projects/spring-framework/blob/v7.1.0/spring-jdbc/src/main/java/org/springframework/jdbc/datasource/DataSourceUtils.java) `applyTimeout`, [`ResourceHolderSupport.java`](https://github.com/spring-projects/spring-framework/blob/v7.1.0/spring-tx/src/main/java/org/springframework/transaction/support/ResourceHolderSupport.java)
- [P1] PostgreSQL 17 [PREPARE](https://www.postgresql.org/docs/17/sql-prepare.html), [protocol flow](https://www.postgresql.org/docs/17/protocol-flow.html)
- [P2] PostgreSQL 17 [client settings](https://www.postgresql.org/docs/17/runtime-config-client.html)
- [PB1] PgBouncer [`ignore_startup_parameters`](https://www.pgbouncer.org/config.html)

# Measuring ingest

How to find out what Outpost's ingest path can actually take, and how to read
the answer. Ingest is the one surface where load is not under our control: SDKs
send what they send, and the only lever we have is shedding.

## The shape of the thing being measured

```
POST /api/{project}/envelope/
  → stream wire body to an ephemeral spool file
  → stream-parse the spool
  → validate Project Key        (bounded in-memory cache; one DB query on miss)
  → IngestQueue.offer()         ← ArrayBlockingQueue of spool references (50 000)
      full? → 429 + Retry-After + X-Sentry-Rate-Limits
  → 200
                                  ⋮  asynchronous
  ingest-worker-N               ← outpost.ingest.workers (2)
  → nextBatch(max-batch 500 envelopes, linger 1 s)
  → stream-parse each spool
  → Events / Logs / Transactions process each item
                                ← log/span items in slices of the rows the BatchBudget can still take
  → the shared BatchBudget fills up to max-batch-rows (5 000) rows or the worker's share
    of the heap (a sixteenth for all workers), then flushes:
      each component stores its rows ← events take a per-project lock, logs use binary COPY for batches
      remove the spools whose rows that flush covered

  ingest-spool-reaper           ← outpost.ingest.spool-sweep-interval (5 min)
  → remove spool files with no live queue entry, untouched for spool-max-age (1 h)
```

The accept side and the drain side fail in completely different ways, and
conflating them is the main way to get a wrong answer:

- **Accept side** is a bounded spool write, a streaming parse, a cached Project Key lookup, and an enqueue. It will happily
  acknowledge far more than the system can store.
- **Drain side** is where the work is. `EventStore` takes
  `pg_advisory_xact_lock` for the project, filters duplicates and muted drops,
  then updates issues and both rollups in one statement per project batch.
  It still inserts every retained event.

So *accepted per second is not capacity*. Stored rows per second is.

> **The buffer bounds envelope count without retaining envelope payloads.**
> `queue-capacity` is 50 000 fixed-size spool references. Parsed trees and
> attachment bytes exist only while a worker digests one envelope, so queued
> heap use no longer scales with envelope size. Disk capacity is now the
> variable-size bound; an unwritable or full spool filesystem returns 500 and
> logs the failure. Crashes and drain timeouts leave spool files with no queue
> entry behind, so a periodic sweep reclaims anything untouched for
> `spool-max-age` — watch `outpost.ingest.spool.reaped.files`, since a steady
> non-zero reap rate means envelopes are being spooled and then abandoned.

## Metrics

Every meter is registered in
`server/src/main/java/dev/outpost/ingest/IngestMetrics.java` and exposed on the
management port:

```bash
curl -s localhost:9090/actuator/prometheus | grep outpost_ingest
```

The management port defaults to `9090` (`OUTPOST_MANAGEMENT_PORT`) and is
deliberately **not** published by `docker-compose.yml` — `SecurityConfig` ends in
`permitAll`, so actuator on the public port would be world-readable. The
`/healthz` and `/readyz` probes stay on the main port and are unaffected.

| Meter | What it tells you |
| --- | --- |
| `outpost_ingest_envelopes_total{outcome}` | `accepted` / `rejected` / `forbidden` / `malformed` / `oversize` |
| `outpost_ingest_otlp_requests_total{signal,outcome}` | The same outcomes for OTLP/HTTP exports. A body accepted with 200 that the worker then cannot decode is counted again as `malformed`, so `accepted` overcounts by that number |
| `outpost_ingest_items_total{signal,outcome}` | Items reaching the buffer, `accepted` / `rejected` per signal — one envelope can carry several. The envelope-level outcomes reject before an item exists, so they never appear here |
| `outpost_ingest_queue_depth` / `_capacity` | **The leading indicator.** Depth climbs long before the first 429 |
| `outpost_ingest_queue_wait_seconds{signal}` | Dwell time in the buffer. The delay an SDK cannot see |
| `outpost_ingest_batch_size` | Envelope references per worker drain — small batches mean the linger is dominating |
| `outpost_ingest_flush_rows` | Rows per store flush. Pinned at `max-batch-rows` means drains are being split; one drain can produce several flushes |
| `outpost_ingest_process_seconds{signal}` | Pipeline cost |
| `outpost_ingest_store_seconds{signal}` | Persistence cost — usually where the time is |
| `outpost_ingest_dropped_total{stage}` | Items lost at `pipeline` or `store`. Should be zero |
| `outpost_ingest_spool_reaped_files_total` / `_bytes_total` | Orphaned spool files swept and disk reclaimed. Should be zero in steady state — a non-zero rate means envelopes are spooled and then abandoned |

Watch **queue depth and queue wait together**. A rising wait under a flat accept
rate means the drain side is the constraint, which is the distinction a 429 alone
cannot make: by the time a 429 appears, the buffer has been full for a while.

## Running the benchmark

```bash
cd server && ./gradlew ingestBenchmark      # Docker must be running
```

(The sibling task is `retrievalBenchmark`; both are excluded from `test` by the
`benchmark` tag and separated from each other by an `ingest` / `retrieval` tag.)

It is excluded from `./gradlew test` and therefore from CI, because throughput on
a shared machine is not something you can put a threshold on without flaking. The
pass/fail half of the question — that a full buffer sheds correctly, with the
headers the SDKs read — lives in `IngestBackpressureIntegrationTest`, which
**does** run in CI and contains no wall clock at all.

Both tasks run with a 2 GB heap by default (`-Pbench.heap=4g` to override).
Gradle's 512 MB default is not a realistic server heap, and it matters more than
it looks: the workers still materialize one envelope at a time while digesting
it, and the benchmark measures allocation, not only retained heap. Both tasks
always rerun (never up-to-date), because the point is a fresh measurement, not a
cached verdict. `-Pbench.target=http://host:8080` with `-Pbench.projectId` /
`-Pbench.key` drives a real deployment. `-Pbench.scale=0.1` seeds a tenth of the
retrieval dataset (about 5 minutes, most of it the fixed per-scenario
measurement window).

Each run writes a Markdown table and a JSON copy to
`server/build/reports/ingest-benchmark/`. The Markdown is meant to be pasted into
a PR body.

Scenarios, in `server/src/test/java/dev/outpost/bench/IngestBenchmark.java`:

| Scenario | Question |
| --- | --- |
| `errorBurstThroughDrain` | How long do 32 clients take to send 36,000 errors and drain the queue, including in-flight writes? |
| `newlineDelimitedErrorBurstThroughDrain` | Same errors with the optional item length omitted |
| `errorEnvelopeStepLoad` | Sustained error events per second |
| `logBurstThroughDrain` | Time to store 1.2 million log records from 32 clients, including the final queue drain. Each run starts with empty log and attribute catalog tables. The driver prepares envelopes before timing and checks both row and catalog counts afterward. |
| `logEnvelopeStepLoad` | Log records per second (100 per envelope, as the SDKs batch them) |
| `transactionEnvelopeStepLoad` | Transactions per second, each fanning out into spans |
| `singleVersusMultiProjectThroughput` | Does throughput scale with projects? Isolates the per-project advisory lock |
| `singleVersusMultiProjectLogThroughput` | The same comparison for logs, which take no advisory lock — a gain would point at per-project work elsewhere |
| `burstBeyondQueueCapacity` | Does an overload shed cleanly instead of falling over, and does every acknowledged row reach storage? Uses a driver-safe 3 200/s for three queue capacities, and holds the drain meanwhile so that the queue fills on any machine |

The report distinguishes the target `offered/s`, the actual scheduler pace,
and the rate the driver dispatched after its own in-flight limit. Any non-zero
driver `failed` or `shed` count invalidates a server-capacity comparison and
fails the embedded benchmark. Queue wait is an exact per-step average; an
in-process percentile cannot be reset or subtracted safely between plateaus. It
includes the verified drain, so every accepted envelope in the step contributes.

### The allocation columns

`alloc MB` and `alloc KB/env` come from `AllocationProbe`, which reads the
per-thread allocation counters (`ThreadMXBean.getThreadAllocatedBytes`) for
Tomcat's `http-nio-*` threads and the `ingest-worker-*` threads. Request threads
are sampled as soon as every HTTP response has arrived; worker threads remain in
the window until the queue has fully drained. This is the column to quote in a
PR that claims to have removed a copy — `stored/s` will barely move for one,
because on a 2 GB heap allocation is not yet the constraint.

Three properties it is worth knowing about:

- **GC-independent.** The counters are monotonic and count every byte handed
  out, whether it survived a millisecond or the whole run. A before/after is
  therefore not measuring where the collector happened to be on its sawtooth,
  which is what `totalMemory() - freeMemory()` deltas measure.
- **Server-side only.** The in-JVM driver generates envelopes and runs an HTTP
  client in the same process. It dispatches on virtual threads, whose allocation
  is charged to their `ForkJoinPool` carriers, so the thread-name filter excludes
  the driver by construction rather than by luck.
- **Charged to the step that caused it.** The window closes once the queue has
  drained, not when the offered load stops. Past the knee most of a plateau's
  store work happens after its last request, and closing the window earlier would
  bill that work to the following step — making the overloaded step look cheap
  and its successor look expensive. The accept-side checkpoint also prevents
  idle Tomcat threads from timing out during a long drain and taking their
  allocation counters with them.

`alloc KB/env` divides by 200s **and** 429s, because shedding happens after the
parse: a rejected envelope has already paid for one. The unit is the envelope, so
a log envelope carrying 100 records is legitimately ~100× an error envelope.
Compare within a scenario, not across.

Expect the figure to *drift down* on the saturated steps of a ladder — 116 KB at
200/s against 89 KB at 3 200/s on the error ladder. Nothing got cheaper: a shed
envelope pays for the parse and never for the store, so a step that is mostly
429s has a cheaper mix. Compare steps with similar 429 shares, and prefer the
unsaturated steps when quoting a before/after.

A `—` in these columns means the probe's thread-name filter matched nothing — if
Tomcat is ever switched to virtual threads, for instance. It says so on stdout
rather than reporting a confident zero.

### Against a real deployment

The in-JVM run shares a machine with the server, so its numbers are a floor —
reproducible enough to compare a before against an after, not a capacity
statement. For an absolute number, drive a real instance:

```bash
./gradlew ingestBenchmark \
  -Pbench.target=http://host:8080 \
  -Pbench.projectId=1 \
  -Pbench.key=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
```

That enables `RemoteIngestBenchmark` and skips the embedded one. It reports
client-side figures only; scrape `/actuator/prometheus` on the instance during
the run for the queue columns.

## Writing a benchmark that doesn't lie

Six traps, all of which this harness avoids deliberately — worth knowing if you
extend it.

1. **Closed-loop drivers hide saturation.** N threads looping send-then-wait
   throttle themselves the instant the server slows, so offered load silently
   tracks served load and the knee never appears. `LoadDriver` is open-loop: it
   offers at a fixed rate regardless of how fast answers come back.
2. **Coordinated omission.** Timing from the actual send rather than the intended
   one makes a stalled server look fast, because the driver stopped asking during
   the stall. Latencies here are measured from the instant each request was *due*.
3. **Reused `event_id`s.** The event insert is `ON CONFLICT DO NOTHING`, so
   repeating an id measures a no-op insert. `EnvelopeFactory` issues a fresh one
   every time.
4. **One fingerprint for everything.** Events sharing a fingerprint all contend on
   a single `issue` row *inside* the per-project advisory lock — a degenerate hot
   spot, not production shape. `EnvelopeFactory` spreads over 50 by default; pass
   `1` when you want the worst case on purpose.
5. **The driver can saturate before the server.** An instantaneous spike—or a
   burst rate scaled with queue capacity—can exhaust the driver's in-flight cap,
   the accept backlog, or ephemeral ports before the queue fills. The burst keeps
   a known-good fixed rate and scales duration instead. Driver failures and
   driver-side shedding are reported separately and make the local run fail.
6. **An empty buffer is not an idle ingest path.** Workers remove whole batches
   before persisting them. Clearing fixtures when `queue.size()` reaches zero can
   delete a Project underneath an in-flight batch and contaminate every later
   scenario. Scenario boundaries wait for the outstanding count, which includes
   both buffered and in-flight envelopes, and timeouts fail rather than warn.

## What the first run found

Baseline from 2026-07-29 on a 14-core laptop, 2 GB heap, Postgres in Docker,
the then-current defaults (`queue-capacity` 10 000 parsed items, `workers` 2, `max-batch` 500,
`linger-millis` 1000). **The absolute numbers are machine-specific and will not
reproduce elsewhere. The five findings are structural and will.**

| Signal | Sustained | First 429 at |
| --- | --- | --- |
| Errors | ~700 events/s | 1 600 envelopes/s offered |
| Transactions (5 spans) | ≥1 600 txn/s — never saturated | not reached |
| Logs (100 records/envelope) | ~2 400 records/s, peaking at 40 envelopes/s | not reached before collapse |

1. **The per-project advisory lock is the error-path ceiling.** At an identical
   3 200/s offered against the same two workers, one project stored 480 events/s
   and four projects stored 1 015 — a 2.1× gain from nothing but spreading the
   load. 2.1× is the worker count: with a single project the two workers
   serialize on `pg_advisory_xact_lock` and do the work of one. Raising
   `outpost.ingest.workers` does nothing for a single-project install.

2. **Errors cost ~2× a transaction.** `TransactionStore` has no advisory lock and
   no issue upsert; `EventStore` has both, plus an `issue_env_stats` upsert per
   event. Grouping is the expensive part of error ingest, not the insert. (Since
   #127 there is a second rollup, `issue_release_stats`, batched once per batch
   rather than once per event — see the 2026-08-02 section below for what the
   per-event version of it cost.)

3. **`max-batch` counts items, not records.** A log item holds up to 100 records,
   so a 500-item batch is 50 000 records in one transaction — each with its own
   environment upsert before the batch insert. Log throughput therefore *degrades*
   past 40 envelopes/s instead of plateauing, and at 160/s a single batch did not
   finish inside the 15 s measurement window at all (0 rows stored).
   **Fixed in #106:** a worker now flushes to the stores every
   `outpost.ingest.max-batch-rows` (5 000) rows, whatever the signal, and
   `max-batch` only bounds envelopes per drain — see the 2026-10-30 section below.

4. **One error event costs ~110 KB of allocation.** Measured on the error ladder
   (2026-07-30, `alloc KB/env`): 116 KB at 200/s, holding within a few percent up
   to the knee. The envelope on the wire is under a kilobyte, so the ingest path
   allocates orders of magnitude more than the telemetry it is storing — which is
   what `TODO.md` #3 predicts from the copy count: the raw body, a per-item
   `copyOfRange`, the Jackson tree, two `deepCopy()`s, the gzip array and a JSON
   `String` for the JSONB bind. It is the number to beat when that item is picked
   up.

5. **Backpressure is late but correct.** Queue depth was pinned at 10 000 and
   queue wait p99 had reached ~8 s before the first 429 — an SDK gets no signal
   at all until the buffer is completely full, by which point accepted telemetry
   is arriving eight seconds stale. Accept latency stayed at 1–3 ms throughout,
   so the endpoint gives no hint of the backlog behind it. When shedding did
   engage it was clean: zero 5xx, readiness green, and all 16 925 acknowledged
   envelopes stored.

## Index maintenance on `issue`, measured 2026-08-02

`EventStore.ISSUE_UPSERT` runs **once per event**, not once per batch, and it
bumps `event_count` and `last_seen` every time. Both are indexed, so the update
can never be HOT: each one writes a new heap tuple and an entry into *every*
index on `issue`, including the ones on columns it did not touch. The index count
is therefore a direct multiplier on the error path — the same path finding 2
above already names as the reason errors cost ~2x a transaction.

#126 took that count from three to six. That is a doubling of per-event index
maintenance on the hottest write in the system, so it was measured rather than
argued about — six paired runs of the saturated single-project error ladder,
alternating before/after on one machine:

| | stored/s, 6 measurements | mean | spread |
| --- | --- | --: | --: |
| 3 indexes | 1707, 1729, 1770, 1779, 1806, 1824 | 1769 | 6.6% |
| 6 indexes | 1671, 1673, 1727, 1735, 1767, 1822 | 1733 | 8.7% |

**−2.1% of means, against a 7–9% spread, with the distributions overlapping and
the sign flipping between adjacent pairs.** The 4-project variant moved −0.2%.
`alloc KB/env` was unchanged to three digits, which is the expected shape: index
maintenance is Postgres-side work and does not touch JVM allocation.

The honest reading is that the cost is below what this harness resolves on this
machine — **not** that it is zero. The noise floor is ~7%, so anything smaller is
invisible here. Two caveats on generalizing it: `EnvelopeFactory` spreads over 50
fingerprints, so 50 issue rows absorb the batch, and an install with far more
distinct issues per batch touches proportionally more index pages; and this
ladder saturates on the per-project advisory lock (finding 1), which may mask a
storage-side cost that would show on a lock-free path.

Worth knowing before adding a seventh index: **nothing in CI will catch it.** The
ingest benchmark is excluded from `test` by the `benchmark` tag, so a future index
on `issue` gets measured only if someone chooses to.

## Index maintenance on `issue`, 6 → 8, measured 2026-12-06

V28 added `(status, first_seen DESC, id DESC)` and `(project_id, status,
first_seen DESC, id DESC)` for the Issue list's first-seen sort. `first_seen`
never changes, but the upsert is still never HOT, so both indexes take an entry
per event. Six alternating before/after pairs of
`singleVersusMultiProjectThroughput`, stored/s, on one machine (14 CPUs, 2 GB
heap). The first pair is set aside: its *before* ran cold at 1662/s, 28 % under
every other run.

| | 1 project, pairs 2–6 | mean | 4 projects, pairs 2–6 | mean |
| --- | --- | --: | --- | --: |
| 6 indexes | 2302, 2316, 2302, 2257, 2267 | 2289 | 2788, 2659, 2706, 2736, 2772 | 2732 |
| 8 indexes | 2247, 2250, 2323, 2277, 2225 | 2264 | 2579, 2810, 2711, 2593, 2845 | 2708 |

**−1.1 % and −0.9 % of means, with the sign flipping between pairs.** Same
reading as 3 → 6: below what this harness resolves, not zero, with the same two
caveats.

## Index maintenance on `log_record`, measured 2026-08-03

#128 took `log_record` from four indexes to six, adding `("timestamp" DESC, id
DESC)` and `(project_id, "timestamp" DESC, id DESC)`. Unlike the `issue` case
above this is a pure append path — `LogStore` batch-inserts and never updates — so
there is no HOT consideration, just two more index entries per record.

**Measuring it meant fixing the ladder first.** `LOG_RATES` ran `10..160`
envelopes/s, and at its top step the queue still drained to depth 0 with nothing
shed — so every step reported the offered rate played back, and the scenario could
not price a change to the log write path at all. That violates the ladder's own
contract ("the knee should land in the middle of each ladder"), so it was raised to
`40..640`. The knee is now inside it, between 320 and 640 envelopes/s.

`logEnvelopeStepLoad` on the raised ladder, before and after, same machine:

| offered | stored/s before | stored/s after | queue depth before | after | queue wait ms before | after |
| --: | --: | --: | --: | --: | --: | --: |
| 40/s | 3 997.6 | 3 997.3 | 0 | 0 | 0.9 | 0.9 |
| 80/s | 7 997.6 | 7 997.6 | 0 | 0 | 0.7 | 0.7 |
| 160/s | 15 995.5 | 15 995.5 | 0 | 0 | 0.6 | 0.6 |
| 320/s | 31 995.5 | 32 002.1 | 0 | 0 | 0.9 | 1.2 |
| **640/s** | **43 480.9** | **43 946.7** | 2 077 | 2 008 | 1 520 | 2 260 |

Up to 320 envelopes/s — 32 000 records/s — both keep up exactly. At 640/s both
saturate, and the ceiling is the number that matters: **43 481 records/s before
against 43 947 after, a 1.1 % difference in the direction that adding two indexes
cannot physically produce.** So the maintenance cost is below what this harness
resolves even at the knee.

Two caveats on that, in the same spirit as the `issue` section above. This is a
single pair, not the six the #126 measurement used, and that measurement put the
noise floor near 7 % — 1.1 % is comfortably inside it. And `EnvelopeFactory` sends
every log envelope to one project, so nothing here exercises many partitions being
written at once. What the pair rules out is a *large* regression; it does not
establish that the cost is zero.

The cost that *was* resolvable is storage, and it is not small: at 2 000 010
records the two indexes occupy 78 MB and 95 MB against a 651 MB heap and the
374 MB the original four already cost — 90 bytes per record, a ~46 % increase in
index storage for `log_record`. See `V11__log_stream_indexes.sql` for why each of
the two is there and why a third for `environment` is not.

## A row budget for every store call, measured 2026-10-30

#106: `max-batch` bounded the **envelopes** a worker drained, not the work. A log
envelope carries 100 records, so a full drain could put 50 000 log rows into one
store call and one transaction. The fix adds `outpost.ingest.max-batch-rows`
(5 000): `StoreBatch` hands telemetry to the stores whenever it holds that many
rows, counting an event, a log record, a txn and a span as one row each, and the
envelopes whose rows a flush covered are released right then. `max-batch` keeps
its meaning, envelopes per drain. Log and span items longer than what the batch
can still take are processed in slices, so the processed rows a worker holds are
bounded too. That last part is guarded deterministically in CI, in
`IngestWorkersTest` and `StoreBatchTest`, by an item larger than the budget and
by mixed signals across projects. The benchmark only prices the trade.

**The collapse in finding 3 no longer reproduces on `main`.** It needed #107's
per-row environment upserts as well. With those batched, the oversized
transaction still showed, but as **latency** rather than lost throughput: past
the knee, the log store ran ~40 calls a plateau at a p99 of 2.4 s.

The `store p99 ms` column is exact per plateau. `StoreLatencyProbe` joins a
fresh registry to the application's for one plateau and its drain, because the
production timer's percentiles decay over two minutes and cannot be reset.
Three runs each, the median with the range, on a 14-core laptop:

| scenario | step | stored/s before | stored/s after | store calls before | after | store p99 ms before | after |
| --- | --- | --: | --: | --: | --: | --: | --: |
| log x100 | 160/s | 15 994 (15 992–15 995) | 15 994 (15 993–15 994) | 2 400 | 2 400 | 21 | 20 |
| log x100 | 320/s | 31 978 (31 945–31 980) | 31 987 (31 985–31 991) | 4 341 | 4 538 | 22 | 21 |
| log x100 | **640/s** | 37 678 (34 680–41 440) | **42 956** (42 946–43 103) | 40 | 208 | **2 416** | **268** |
| log x100, 1 project | 640/s | 42 864 (42 639–44 455) | 46 515 (46 395–46 555) | 49 | 213 | 2 147 | 243 |
| log x100, 4 projects | 640/s | 40 612 (38 288–41 242) | 40 896 (40 858–41 485) | 34 | 205 | 2 416 | 285 |
| transaction | 1600/s | 1 600 | 1 600 | 12 881 | 14 590 | 5 | 3 |
| error | 3200/s | 1 378 (1 172–1 763) | 1 718 (1 596–1 722) | 103 | 104 | 704 | 570 |

Read it with different confidence per signal:

- **Logs past the knee: store p99 fell ninefold, 2.4 s to 0.27 s**, because each
  call now carries ≤ 5 000 rows instead of whatever the backlog had grown to. That
  is the mechanism the issue named, and it reproduced on every run. Throughput at
  640/s did not drop and probably rose: the median is +14 % on the ladder and
  +8.5 % on the single-project rerun. The baseline's own spread is 19 %, though, so
  the reliable claim is "no throughput was paid for the bounded latency".
  Below the knee nothing moved, as expected, since drains there are under the
  budget anyway.
- **Errors and transactions: unchanged by construction.** An error drain is at
  most 500 rows and a 5-span transaction drain at most 3 000, both under the
  budget, so neither ever splits. The error ceiling did read ~25 % higher, but
  there is no mechanism for that. The baseline runs were also the noisiest of
  the set; run 1 overlapped other test work on the machine. Treat it as noise,
  not a win.
- **Multi-project logs** behave like single-project ones before and after.
  `LogStore` takes no per-project lock, so this was a check that the budget does
  not interact with project count, and it does not.

Every ladder stayed monotonic in `stored/s` and never read 0 with a non-empty
queue. All three burst runs stored exactly what they acknowledged.

What the budget does **not** bound is one transaction in hand. A transaction with
more spans than the budget is still processed whole. Only then is it stored as the
txn with its first spans, with the rest as separate span rows. Its size is bounded
by the 20 MiB envelope limit, not by `max-batch-rows`.

## The attribute key catalog, measured 2026-12-10

ADR-0054 adds one upsert into `log_attribute_key` after every stored log batch. `logEnvelopeStepLoad`
on the same machine, alternating a checkout without it (before) and with it (after), two runs each:

| Run | stored/s at 640/s | store p99 ms | store max ms | alloc KB/env |
| --- | --: | --: | --: | --: |
| before | 41 709 | 268 | 285 | 916 |
| after | 40 799 | 285 | 293 | 937 |
| before | 41 039 | 268 | 282 | 914 |
| after | 42 146 | 260 | 267 | 937 |

Throughput and store latency at the knee overlap run to run. Below the knee every step stores
what it is offered in both. The one consistent difference is allocation, about 2 % more per
envelope (the per-batch tally and the JSON it sends), and 3 % at the lower steps.

## The release rollup, measured 2026-08-02

#127 moved the issue-list `release=` filter off `event` and onto an
`issue_release_stats` rollup, which means `EventStore` maintains a second rollup
on the write path. The first version of that upsert ran **once per event**, next
to the `issue_env_stats` one finding 2 above already names as part of why errors
cost ~2x a transaction. Single runs of the saturated error ladder, same machine,
back to back:

| | 1 600/s offered | 3 200/s offered |
| --- | --: | --: |
| before the rollup (`b1e43e4`) | 1 520 stored/s | 1 743 stored/s |
| rollup, upsert per event | 1 130 (−26%) | 1 172 (**−33%**) |
| rollup, one `batchUpdate` per batch | 1 451 (−4.5%) | 1 592 (−8.7%) |

**The per-event version cost a third of peak error throughput, and batching gives
back about three quarters of that.** The 1 600/s step is the clearer signal: it
was a sustainable plateau before (queue depth 202) and stopped being one with the
per-event upsert (depth 6 055, average queue wait 157 ms → 2 244 ms).

Read the two rows with different confidence. **−33% is four times the ~7% noise
floor** the #126 section establishes for this harness, and the four lower rungs of
the ladder match the baseline to 0.1 rows/s, so the regression is real. **−8.7% is
barely above that floor** — these were single runs, not the six paired ones #126
got, so the residual cost of the batched rollup is *not* resolved here. It is
somewhere between free and ~9%.

The useful inference is about the mechanism rather than this rollup: the cost that
batching removed was the **round trip per event**, not the row write, and the same
shape applies to the `issue_env_stats` upsert three lines above it, which still
runs per event and has never been measured against a batched alternative. That is
the cheapest untested throughput idea currently visible on the error path.

Same caveat as #126 on catching a regression like this: **nothing in CI would
have.** The per-event version passed every test in the repo, including the guard
that proved the read-side fix worked. It was found by running the ingest
benchmark by hand, which is opt-in.

## Error bursts through drain, measured 2026-12-20

In sequential runs on the same 14-CPU host with Java 25.0.2, a 2 GiB heap
and Testcontainers Postgres 17, the median throughput through drain rose
**3.75× with explicit item lengths** and **10.06× with newline framing**.
These are uncompressed, single-project error bursts on macOS with `fsync`
off, and the ratios do not carry over to production. With durable Postgres
on Linux they are 3.2× and 4.6×, and 1.5× once the database holds over ten
million events. See [the readiness report](ingest-readiness-2026-12-20.md)
for those runs, other workloads and a 30-minute soak.

| Item framing | Baseline trials (stored/s) | Optimized trials (stored/s) | Median time before → after |
| --- | --- | --- | --- |
| Explicit length | 1,916 / 1,907 / 1,912 | 6,483 / 7,173 / 7,395 | 18.826 s → 5.019 s |
| Newline | 720 / 721 / 716 | 7,130 / 7,238 / 7,370 | 50.028 s → 4.973 s |

An earlier explicit-length run with only the database change reached a
median 3,773 stored/s against 1,957 stored/s in its baseline (1.93×).

In a separate 47-second step at 3,200/s, the optimized server accepted
and stored all 150,400 errors. Queue depth ended at zero. This load no
longer filled the queue, so `burstBeyondQueueCapacity` now holds the drain
while it sends.

From `server/`, run the two scenarios with Docker available.

```bash
./gradlew ingestBenchmark \
  --tests dev.outpost.bench.IngestBenchmark.errorBurstThroughDrain \
  --tests dev.outpost.bench.IngestBenchmark.newlineDelimitedErrorBurstThroughDrain
```

For a baseline, keep the same benchmark code and use the production sources
from `e4d5fc18`. Each scenario warms up with 3,200 requests and runs three
36,000-request trials against one project with 50 rotating fingerprints.
Each client waits for its response before sending again. The timer starts
before the first send and stops when the queue and workers are idle. The
idle poll can add up to 200 ms. Each trial requires all HTTP responses to
be 200 and verifies both the stored row count and the sum of issue counts.
The console and report conditions give each trial's rows/s.

A length field lets the parser read the body in bulk. Without it, the parser
looks for a newline one byte at a time. Before buffering, each byte required
a read from the spool file. Both the controller and the workers parse that
file. A 2 KiB buffer lets them scan in memory while keeping the envelope
size limits and disk-backed queue.

For errors, the project lock previously covered two synchronous database
calls per event plus batched writes. A single statement now groups by
fingerprint, updates the issue and both rollups, and returns issue IDs.
Arrival order selects the final issue details and the first notification.
Event timestamps determine the time range.

## Related

- [`ingest-readiness-2026-12-20.md`](ingest-readiness-2026-12-20.md) — the review
  of the buffered parser and the batched Issue statement, with durable Postgres
- [`measuring-retrieval.md`](measuring-retrieval.md) — the read path, measured on
  the same two-tier split: CI guards that assert logical I/O and plan shape, and
  an opt-in `retrievalBenchmark` that reports latency. It reuses `LoadDriver` and
  the report plumbing here verbatim.
- `docs/adr/0002-best-effort-ingestion.md` — why the buffer is bounded and in
  memory, and why 429 is the shedding mechanism.
- `docs/adr/0001-single-instance-deployment.md` — why in-process percentiles are
  accurate here; there is nothing to aggregate across.
- `TODO.md` items #3, #6 and #8 — the ingest work this harness exists to justify
  and verify.


## Binary COPY for log records, 2026-12-20

Multi-row log batches stream to PostgreSQL in binary format. All indexes stay in place.
To compare the worker settings on one machine, run these commands from `server/` with Docker running.

```sh
./gradlew ingestBenchmark --tests '*IngestBenchmark.logBurstThroughDrain' --tests '*IngestBenchmark.errorBurstThroughDrain'
OUTPOST_INGEST_WORKERS=8 OUTPOST_INGEST_MAX_BATCH=50 ./gradlew ingestBenchmark --tests '*IngestBenchmark.logBurstThroughDrain' --tests '*IngestBenchmark.errorBurstThroughDrain'
```

Local PostgreSQL 17 Testcontainers fixture with `fsync=off`, one project, 32 clients.
The figures are medians of three bursts after warm-up, with ranges in brackets.
Each run includes time to drain outstanding requests. The log driver prebuilds 12,000 envelopes
of 100 records each. Each error burst sends 36,000 envelopes with one event each.

| Workers | Envelopes per drain | Log records/s | Error events/s |
| ---: | ---: | ---: | ---: |
| 2 | 500 | 89,771 (89,013–91,413) | 7,080 (6,057–7,246) |
| 8 | 50 | 119,419 (101,582–136,705) | 4,351 (4,068–4,541) |

Both runs use COPY for log batches. The 5,000-row cap is unchanged. At 100 log records per envelope,
50 envelopes fill the budget. A single project's errors share an advisory lock, and reducing the
batch size means more transactions for the same number of errors. Keep the two-worker default for
mixed traffic and benchmark the smaller drains on log-heavy installations.

For a separate durability check, I ran only `logBurstThroughDrain` on PostgreSQL 17 with
`fsync=on`, `synchronous_commit=on`, `shared_buffers=512MB` and `max_wal_size=4GB`.
I copied the same benchmark to `43b2a332` for the JDBC baseline. Each configuration started
a fresh container. All eight indexes remained in place.

| Writer | Workers | Envelopes per drain | Three runs, log records/s | Median | Relative |
| --- | ---: | ---: | --- | ---: | ---: |
| JDBC batch | 2 | 500 | 42,374 / 41,877 / 44,105 | 42,374 | 1.00× |
| Binary COPY | 2 | 500 | 88,051 / 92,468 / 97,993 | 92,468 | 2.18× |
| Binary COPY | 8 | 50 | 119,906 / 112,401 / 139,762 | 119,906 | 2.83× |

These are short bursts on empty tables with repetitive bodies. The numbers say little about
steady state on an installation with a large active partition.

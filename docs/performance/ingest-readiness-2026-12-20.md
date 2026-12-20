# Ingest optimizations: production readiness, 2026-12-20

An independent review of two uncommitted changes on top of `e4d5fc18`: a buffered envelope parser, and one set-based statement per batch for
Issues and their rollups.

## 1. Summary

**Verdict: GO**, for the working tree as it now stands, which includes one fix this review added.

- **Correct.** Old and new code left identical database state, notifications and counters over 300 random histories (69,861 events), and the
  two parsers agreed on 40,000 random envelopes. All 1,442 backend tests pass.
- **Faster, by less than claimed in most cases.** With durable PostgreSQL on Linux, small-event bursts store 3.2× (explicit length) and 4.6×
  (newline) as many events per second, not 3.75× and 10×. The claimed figures reproduce, but only on macOS with `fsync` off.
- **The gain shrinks as the database grows.** At 12 to 18 million stored events the sustained rate rose from 4,000/s to 6,000/s, **1.5×**,
  because PostgreSQL's index writes become the limit.
- **The gain is largest on realistic newline-framed payloads.** A 21 KB event went from 132/s to 1,793/s, 13.5×.
- **It held for 31.7 minutes at 5,000/s:** 9,500,000 events accepted, stored and counted, no rejection, no drop, no leak.
- **An existing fault was found and fixed.** The duplicate check could fall into a plan that cut throughput by up to 12 times. The baseline has it
  too.

| | As submitted (D) | With the fix (E) |
| --- | --- | --- |
| Correctness | No difference from the baseline found | Same |
| Small-event bursts against the baseline | 3.2× and 4.5× | 3.2× and 4.6× |
| After a weekly rollover onto a partition analyzed while empty | 930 to 4,972 events/s | 10,788 to 10,926 events/s |

## 2. Verdict per change

| Change | Verdict | Why |
| --- | --- | --- |
| Buffered parser | **GO** | One line. No accepted envelope parses differently and no HTTP status changed. 3.4× less server CPU per newline-framed event. On its own it does not raise the database ceiling |
| Batched Issue and rollup statement | **GO** | Equivalent state. 3.5× less PostgreSQL CPU per event in large batches. Costs 13 to 21 % more PostgreSQL CPU per event when batches hold one event, and 11 % throughput when 1 % of events are poison |
| Replanned duplicate probe (added here) | **GO** | Removes the collapse in section 8. No measurable cost at capacity |

They apply and compile separately: see `patches/` in the [evidence](#evidence).

## 3. Before and after

A is the baseline, B the parser only, C the batched statement only, D both as submitted, E both plus the probe fix. Medians of three rounds
with the range in brackets. Each round used a fresh database and JVM per variant, in rotated order.

**Bursts of 45,000 small errors (0.7 KB), 64 clients, timed until the last one is stored**

| | A | B | C | D | E |
| --- | --: | --: | --: | --: | --: |
| Stored/s, explicit length | 3,419 (3,391–3,456) | 3,553 (3,490–3,577) | 8,398 (8,231–8,563) | 10,975 (10,767–11,136) | 11,051 (10,817–11,142) |
| Stored/s, newline | 2,352 (2,272–2,361) | 3,610 (3,507–3,657) | 3,123 (3,051–3,212) | 10,675 (10,244–10,815) | 10,860 (10,723–11,235) |
| Accepted/s, newline | 10,748 | 23,987 | 10,381 | 23,536 | 24,259 |
| HTTP p50 / p95 / p99 ms, newline | 2.9 / 34 / 52 | 1.1 / 12 / 17 | 2.9 / 35 / 56 | 1.1 / 12 / 19 | 1.2 / 12 / 17 |
| Mean queue wait, newline | 8.6 s | 5.6 s | 6.4 s | 1.6 s | 1.6 s |
| Mean store call, newline | 139 ms | 229 ms | 31 ms | 36 ms | 36 ms |

The changes need each other for newline traffic: alone, the parser hits the database limit and the statement hits the parser limit.

**Sustained for 30 s without a backlog, one project, explicit length, nearly empty database** (two rounds, same result unless noted)

| A | B | C | D | E |
| --: | --: | --: | --: | --: |
| 3,500/s | 3,500/s | 10,000/s | 14,000/s | 14,000/s |

One of D's two rounds also passed at 15,000/s by the script's rule, with 11,300 envelopes still queued. It is not counted.

**Claims checked**

| Claim | Result |
| --- | --- |
| 1,912 → 7,173 events/s, 3.75× | Reproduced on the author's setup (1,924 → 7,356). **3.2×** with durable PostgreSQL on Linux |
| 720 → 7,238 events/s, 10.06× | Reproduced on the author's setup (710 → 7,321). **4.6×** on Linux, where a one-byte file read costs far less than on macOS |
| 150,400 events at 3,200/s, no failures | Not rerun in that form. Well inside the measured capacity |
| 1,420 passing tests | Consistent. 1,442 now, with this review's 22 |

## 4. Workloads

Baseline against E, bursts of 30,000 envelopes (fewer for large payloads), three alternating rounds.

| Workload | Event size | A stored/s | E stored/s | Change |
| --- | --: | --: | --: | --: |
| 1 fingerprint | 0.7 KB | 2,585 | 11,680 | 4.5× |
| 50 fingerprints | 0.7 KB | 3,496 | 11,215 | 3.2× |
| 500 fingerprints | 0.7 KB | 3,577 | 7,809 | 2.2× |
| 5,000 fingerprints | 0.7 KB | 3,378 | 6,838 (4,033–6,994) | 2.0× |
| Every event its own Issue | 0.7 KB | 3,278 | 6,323 | 1.9× |
| 4 projects | 0.7 KB | 4,670 | 11,117 | 2.4× |
| Gzip, explicit length | 0.5 KB | 3,575 | 10,811 | 3.0× |
| Gzip, newline | 0.5 KB | 3,458 | 10,777 | 3.1× |
| Medium, explicit length | 21 KB | 1,849 | 3,070 | 1.7× |
| Medium, newline | 21 KB | 132 | 1,793 | **13.5×** |
| Medium, gzip | 1.6 KB sent | 1,915 | 3,280 | 1.7× |
| Large, explicit length | 188 KB | 409 | 445 | 1.1× |
| Large, newline | 188 KB | 14 | 215 | **15×** |
| Errors, logs, transactions and spans | 2.9 KB | 14,751 rows | 38,235 rows | 2.6× |
| The same over 4 projects | 2.9 KB | 15,147 rows | 40,060 rows | 2.6× |
| Half of the events redelivered | 0.7 KB | 2,989 | 7,140 | 2.4× |
| 5 environments, 20 releases | 0.7 KB | 3,420 | 9,595 | 2.8× |
| 3 environments, 500 releases, 500 fingerprints | 0.7 KB | 3,115 | 5,690 | 1.8× |
| 10 events per envelope, each its own Issue | 0.7 KB each | 3,682 | 7,630 | 2.1× |
| **1 % poison events** | 0.7 KB | 1,340 (1,316–1,430) | 1,191 (1,184–1,287) | **−11 %** |
| 20/s and 300/s | 0.7 KB | keeps up | keeps up | none |

**Regressions**

- **Poison events.** One bad row makes the batch retry row by row (ADR-0022), and the new statement is heavier for a single row. All three E
  runs of this workload were flagged, because the load generator was at 86 to 90 % CPU during its half second of sending. They are reported
  anyway: the backlog, not the sender, set the rate.
- **Low traffic.** At 1,000/s batches hold about one event, and PostgreSQL CPU per event rose from 483 to 586 µs (explicit length) and from
  534 to 605 µs (newline). That is about a tenth of a core at 1,000/s. Server CPU per event fell in the same runs, and latency did not change.

## 5. Sustained load

Workload: small errors, 2 projects, 500 fingerprints, 3 environments, 5 releases, a new user for every event.

| | Soak at 80 % | Overload |
| --- | --: | --: |
| Rate offered | 5,000/s | 8,000/s |
| Duration | 1,900 s | 1,900 s |
| Accepted = stored = counted in all rollups | 9,500,000 | 11,986,404 |
| Stored/s | 4,997 | 6,280 |
| 429 responses | 0 | 2,873,167 |
| Events accepted and then lost | 0 | 0 |
| Connection resets | 0 | 3,653 |
| HTTP p50 / p95 / p99 | 0.3 / 0.4 / 2.9 ms | 0.4 / 483 / 1,837 ms |
| Peak queue depth | 3,713, ended at 0 | 50,000 (full) |
| Pool timeouts, deadlocks | 0 | 0 |
| Longest GC pause | 77 ms | 99 ms |

- **The short capacity test misled.** The first soak ran at 80 % of the 10,000/s this workload sustained for 30 s. It fell behind after about
  8 minutes and 3.5 million events, and became the overload column. The second soak used 80 % of that run's own 31.8-minute average.
- **The limit is index I/O.** WAL per event grew from about 2 KB on an empty database to 13–14 KB, because random keys dirty pages that no
  longer fit in `shared_buffers` and each is written in full after every checkpoint. With the stock `max_wal_size` of 1 GB, checkpoints came
  about 6 seconds apart under overload.
- **No leak.** Old-generation use after young collections crept from 52 to 156 MB, then fell to 97 MB when G1 collected it. A forced full
  collection after 9.5 million events left 70 MB in use.
- **Store latency rises with table size.** Store p99 went from 19 to 184 ms over the soak without a lasting backlog.

**On the database the overload run left behind** (12 to 18 million events, 120 to 150 s steps, one run per step)

| | Highest rate sustained | Next step |
| --- | --: | --- |
| A | 4,000/s, with 2,000 queued and store calls at 145 ms | 4,500/s filled the queue, 124,536 rejected |
| E | 6,000/s, after an early backlog that cleared. A first try at 6,000/s rejected 6,001 | Not tested |

## 6. Correctness and recovery

**Equivalence.** The differential test feeds the same batches to the old and the new `EventStore` and compares Issues (in id order), both
rollups, users, events, releases, notifications in order, and counters after every batch. It covers duplicates in and across batches,
out-of-order timestamps, resolving, muting and dropping between batches, blank releases, awkward text, and 677 poison rows. Nothing differed.

**Parser.** 16 of 40,000 random envelopes, all gzip bodies that were both corrupt and malformed, now report the other of their two errors. Both
are a 400.

| Scenario | A | E |
| --- | --- | --- |
| 28,000 status changes during 40,000 events | All counted, no deadlock | Same |
| Queue full for 13 s behind a lock | 429 with `Retry-After: 30` and `X-Sentry-Rate-Limits`, all accepted events stored | Same |
| Malformed, oversized, gzip bomb, truncated gzip | 400 or 413 | Same |
| Poison rows among valid ones | Only the poison rows dropped (24) | Same (25) |
| Database throttled to 0.15 CPU, 1,500/s offered | 19,084 queued, none lost | 42 queued, none lost |
| Database paused 20 s | None lost | None lost |
| Database killed for 15 s | 2 events dropped and counted | 2 |
| Database killed for 75 s | 4 of 33,000 dropped and counted | 5 of 33,000 |
| Graceful stop with a backlog | 34,012 drained in 8.8 s | 21,100 drained in 1.7 s |
| Killed with a backlog | 34,806 lost, spool files reaped after restart | 23,092 lost, reaped |

Losing queued events in a crash is what ADR-0002 documents. Neither change weakens a guarantee. A faster drain leaves less to lose and more
margin inside the 25 s shutdown timeout.

## 7. Resources

Small explicit-length bursts, medians.

| Per stored event | A | E |
| --- | --: | --: |
| Server CPU | 359 µs | 207 µs |
| Server CPU, newline | 841 µs | 193 µs |
| PostgreSQL CPU | 203 µs | 57 µs |
| WAL | 3.8 KB | 1.9 KB |
| Server allocation per envelope | 133 KB | 130 KB |

| Over a burst | A | E |
| --- | --: | --: |
| Allocation rate | 438 MB/s | 1,192 MB/s |
| Peak heap (2 GB limit) | 321 MB | 273 MB |
| Collections, total and longest pause | 24, 101 ms, 7.0 ms | 21, 79 ms, 6.8 ms |
| Peak spool | 167 MB | 145 MB |
| PostgreSQL disk writes | 191 MB | 140 MB |

The allocation rate rises because more work is done per second. The waits sampled in PostgreSQL were almost all CPU and the per-project
advisory lock. Deadlocks: none in any run. Storage came to about 2 KB per small event, indexes included.

## 8. Problems found and fixed

1. **The duplicate check could scan the whole partition for every event.** PostgreSQL caches one plan per connection for the lookup that finds
   redelivered events. If the live weekly partition was analyzed while empty, the cached plan scans it once per probed event: over a
   second for 500 probes of 45,000 rows, against 1 ms. Any `VACUUM` or `ANALYZE` an operator runs, or the analyze after a restore, does
   that to next week's partition. It needs large batches and lasts until autovacuum analyzes the partition, within about a minute, but the
   queue can fill first. The baseline fell from 3,439 to between 772 and 1,084 events/s and the submitted code from 11,114 to between 930 and
   4,972. **Fix:** `EventStore` has PostgreSQL plan that one lookup afresh for batches of 50 or more. The test fails without the fix (1,313
   scans) and passes with it.
2. **The overload benchmark no longer tested overload.** The submitted change had dropped the assertion that a burst produces 429s, because the
   faster server never filled the queue. The benchmark now holds the drain during the burst, so the queue fills on any machine, and the
   assertion is back: 50,004 accepted, 100,396 rejected, all accepted events stored.
3. **ADR-0022 described the old design.** It said release stats are written one statement per row. It now records the batched statement and the
   replanned probe.
4. **Coverage.** New tests compare a batch with the same events stored one by one, and cover reopening, muting, poison rows, announcing a new
   Issue once, status changes during concurrent batches, and items at every offset of the read buffer. Every mutant on a changed line is
   killed. Eight mutants on older lines of the same two classes survive or are uncovered, and are left for a baseline.

The batched statement also removes a hazard. PostgreSQL re-checks a foreign key when a transaction updates a row it wrote itself, so the old code
checked `issue` about once per event. With that check planned as a scan, the baseline made 39,859 scans of `issue` in a 45,000-event burst
and lost about a quarter of its throughput. D made 190.

**Suspected and ruled out:** a cached plan turning the batched statement quadratic with many fingerprints. Both plan types use hash joins, and
5,000 fingerprints take about 200 ms.

## 9. Risks and limits

- **One laptop.** Apple M3 Max, Docker Desktop, 4 CPUs for the server, 3 for PostgreSQL, 7 for the load generator. `fdatasync` took about
  60 µs there, so a slower disk will lower every number and probably the ratios. Use the ratios, not the rates.
- **Disk growth limits long-run rates** whatever the server does. Raising `max_wal_size` should help, but this was not tested.
- **Small samples.** Three rounds per variant and workload, two for capacity, one per step on the grown database, one soak at 80 %.
- **First-pass results were discarded.** Five of variant B's ten first-pass bursts collapsed to 756–845 events/s. The harness emptied tables
  in a way that set off problem 1. It now recreates the partition, and all tables here come from the clean rerun. Both sets are kept.
- **5,000 fingerprints: one run in three was slow** (4,033 against about 6,900). The foreign key scan above is the likely cause, not confirmed.
- **During a database outage `/readyz` did not answer within 5 s**, in both versions.
- **Not tested:** retention running during ingest, a slow spool disk, x86 hardware, managed PostgreSQL, and OTLP traffic, whose code did not
  change.

## 10. Rollout, monitoring, rollback

**Rollout.** Ship as three commits in this order: parser, batched statement, probe. There is no migration or setting to change. Take a normal
backup, deploy at a quiet time, and watch the first hour and the first Monday (UTC) rollover. If you run your own `VACUUM` or `ANALYZE`, do not
deploy the batched statement without the probe fix.

| Watch | Act when |
| --- | --- |
| `outpost_ingest_queue_depth` | Above 5,000 for 5 minutes |
| `outpost_ingest_envelopes_total{outcome="rejected"}` | Any increase |
| `outpost_ingest_dropped_total{stage="store"}` | Any increase outside a database outage |
| `outpost_ingest_store_seconds{signal="error"}` p99 | Above 1 s. It reached 0.2 s in the soak |
| PostgreSQL log, "checkpoints are occurring too frequently" | Repeated: raise `max_wal_size` |
| `issue.event_count` against its rollups | Any new mismatch, on a spot check after the first day |

The thresholds are judgements from these runs, not measured limits.

**Rollback.** Redeploy the previous image. Both versions read and write the same tables in the same way, so there is nothing to convert. To
drop one change, revert its commit: the parser is independent of the other two.

## 11. Reproducing this

Needs Docker, Python 3 and a JDK 25. The [harness README](../../server/scripts/ingest-readiness/README.md) describes the containers and how
to build the variants. From `server/scripts/ingest-readiness`, one at a time:

```bash
./run-differential.sh
```

```bash
./run-all.sh
```

```bash
python3 soak.py 1900 5000
```

```bash
python3 failures.py A E
```

```bash
python3 rollover.py A D E
```

`run-all.sh` runs the variants, the capacity ladder and the workload matrix, about two hours. The overload run was `python3 soak.py 1900`, and
`grown.py` ran on the database it left. From `server/`, `./gradlew ingestBenchmark` runs the original benchmark and `./scripts/check.sh` the
full check.

| Setting | Value |
| --- | --- |
| Server | `ghcr.io/skolldev/outpost:0.5.0` runtime (Temurin 25.0.5.1) with the jar under test, `-Xmx2g`, G1, 3 GB limit, default Outpost settings |
| PostgreSQL | `postgres:17-alpine`, `random_page_cost=1.1` as in `docker-compose.yml`, all else default: `fsync` and `synchronous_commit` on, `shared_buffers` 128 MB, `max_wal_size` 1 GB |
| Host | Docker 29.10.1, 14 CPUs and 14 GB for its VM |

### Evidence

In [`evidence/ingest-2026-12-20/`](evidence/ingest-2026-12-20/):

| File | Content |
| --- | --- |
| `results.jsonl` | Every run of the clean pass, one per line, with the reason where a run is invalid |
| `runs.tar.gz` | One-second samples behind each run |
| `capacity.jsonl`, `grown.jsonl`, `failures.jsonl` | Sections 3, 5 and 6 |
| `soak-80pct.log`, `soak-overload.log`, `soak-heap.txt`, `soak-*gc.log.gz` | Section 5 |
| `macos-*.log`, `differential.log.gz`, `jars.sha256` | Claim check, equivalence, jar checksums |
| `patches/` | The submission as received, and the three changes as separate patches |
| `diagnosis/` | The discarded first pass, the plan caught in the act, and the rollover and foreign key experiments |

Local paths, the host name and the throwaway containers' generated passwords are redacted from the logs.

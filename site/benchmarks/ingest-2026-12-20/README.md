# Ingest rates on December 20, 2026

Each row is a separate 30-second test of one project on [Outpost 08e0c5a1](https://github.com/skolldev/outpost/commit/08e0c5a12da225c659cfc41b1e213c399780dbc8). The landing page quotes the highest rate tested for each signal that kept up without a growing queue. These rates are workload examples, not simultaneous capacity or long-term limits.

| Workload | Offered per second | Stored after drain | Envelopes waiting at the end of the step |
| --- | ---: | ---: | ---: |
| Errors | 3,200 | 96,000 | 0 |
| Errors | 5,000 | 150,000 | 0 |
| Transactions with five spans each | 1,600 | 48,000 | 0 |
| Log records in batches of 100 | 64,000 | 1,920,000 | 0 |
| Log records in batches of 100 | 80,000 | 2,400,000 | 813 |

All requests succeeded. The [queue samples](queue.txt) distinguish waiting envelopes from outstanding ones, which include work in progress. At 80,000 log records/s the queue grew, so the page excludes that rate even though every row eventually landed. The [benchmark report](results.json) measures stored rows per second before the final drain. Its offered rates count envelopes, so multiply by 100 for log records.

## Reproduce the measurements

The load generator shared Outpost's Java 25 process on a 14-core laptop with a 2 GB JVM heap. Outpost used its default two workers and batch sizes. PostgreSQL 17 ran in Docker with `fsync` and `synchronous_commit` on. Each step started with empty telemetry tables.

From the repository root with Docker running, use a fresh worktree. The [test-only patch](landing.patch) changes the rates and duration, enables PostgreSQL durability, samples the queue and checks row counts after draining. It truncates telemetry tables in the disposable test container between steps.

```sh
git worktree add --detach ../outpost-ingest-bench 08e0c5a1
git -C ../outpost-ingest-bench apply "$PWD/site/benchmarks/ingest-2026-12-20/landing.patch"
cd ../outpost-ingest-bench/server
./gradlew ingestBenchmark \
  --tests '*IngestBenchmark.logEnvelopeStepLoad' \
  --tests '*IngestBenchmark.errorEnvelopeStepLoad' \
  --tests '*IngestBenchmark.transactionEnvelopeStepLoad'
```

The [longer error test](../../../docs/performance/ingest-readiness-2026-12-20.md#5-sustained-load) used a separate setup with two projects. It stored all 9.5 million events over 1,900 seconds.

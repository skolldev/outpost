---
title: Ingest benchmarks
seoTitle: Self-Hosted Error Tracking Benchmarks
description: Measured ingest rates for errors, transactions and logs in Outpost, with the hardware, settings, raw results and commands to repeat them.
sidebar:
  order: 9
---

These are results from one computer, not guarantees. Use them to compare against your own run.
[Hardware requirements](/docs/guides/running/hardware-requirements/) covers small servers.

## Highest rates

Each signal ran on its own for 30 seconds on 20 December 2026. The table has the highest rate tested at
which the queue did not grow.

| Signal                            | Stored per second |
| --------------------------------- | ----------------- |
| Errors                            | 5,000             |
| Transactions with five spans each | 1,600             |
| Log records in batches of 100     | 64,000            |

At 80,000 log records a second the queue grew. Higher rates of errors and transactions were not tested in
these runs.

| Setting    | Value                                                                            |
| ---------- | -------------------------------------------------------------------------------- |
| Outpost    | commit `08e0c5a1`, which is part of 0.6.0, with default settings                 |
| Computer   | a 14-core laptop, shared with the load generator                                 |
| Java       | 25, with a 2 GB heap                                                             |
| PostgreSQL | 17 in Docker, with `fsync` and `synchronous_commit` on                           |
| Data       | one project, small events, and an empty database at the start of each step       |

The [raw results and commands](https://github.com/skolldev/outpost/blob/main/site/benchmarks/ingest-2026-12-20/README.md)
are in the repository.

## Longer runs

Short runs start with an empty database, and ingest slows down as it fills. These runs sent small errors for
31.7 minutes, with 4 CPUs for Outpost and 3 for PostgreSQL.

| Sent per second | Stored per second | Refused with `429` | Accepted, then lost |
| --------------- | ----------------- | ------------------ | ------------------- |
| 5,000           | 4,997             | 0                  | 0                   |
| 8,000           | 6,280             | 2,873,167          | 0                   |

The first run stored 9.5 million errors. With 12 to 18 million errors already in the database, Outpost still
stored 6,000 a second. The
[full report](https://github.com/skolldev/outpost/blob/main/docs/performance/ingest-readiness-2026-12-20.md) has
the method and the limits of these runs.

## Run it yourself

You need Docker and a clone of the repository.

```bash
cd server && ./gradlew ingestBenchmark
```

It writes a Markdown and a JSON report. Your hardware, the size of your events and the amount of stored data
all change the result.

## Next

- [Hardware requirements](/docs/guides/running/hardware-requirements/)
- [Estimate storage requirements](/docs/guides/running/estimate-storage/)
- [Check system health](/docs/guides/running/check-system-health/)

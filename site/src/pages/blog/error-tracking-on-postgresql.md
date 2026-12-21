---
layout: ../../layouts/Article.astro
title: Error tracking on PostgreSQL, without Kafka or ClickHouse
seoTitle: Error Tracking on PostgreSQL, Without Kafka or ClickHouse
description: How Outpost queues, stores and searches errors, logs and traces with one process and one PostgreSQL database, and where that design stops working.
published: 2026-12-21
---

An error tracker has an awkward workload. Most of the time little happens. Then a deploy goes wrong and
every request sends a stack trace. Large systems put Kafka in front to absorb that, ClickHouse behind it
to store it, Redis beside it to coordinate and an object store for files.

Outpost is for individuals and small teams, so it does all of this with one process and PostgreSQL. This
is how each of those jobs is done instead, what we measured, and what we gave up.

## Absorbing a burst without Kafka

The ingest endpoint checks the project key, writes the request body to a file, puts a reference to that
file in a queue in memory and answers `200`. Background workers read the files and write to PostgreSQL in
batches.

The queue holds up to 50,000 references. They are small and the bodies are on disk, so a deep queue does
not need a large heap. When it is full, Outpost answers `429` with a `Retry-After` header, and Sentry SDKs
back off.

The price is durability. The queue lives in the process, so if Outpost is killed, whatever was still
waiting is gone. We killed it with a backlog on purpose, and it lost 23,092 events. With a normal stop it
stored a backlog of 21,100 events in 1.7 seconds. If you must never lose an event, you need a durable log
such as Kafka, and Outpost is the wrong tool.

## Writing fast enough without ClickHouse

PostgreSQL is slow at many small transactions and good at a few large ones, so the workers write batches:

- **Log records** go in through binary `COPY`.
- **Errors** need more care, because each one also updates its issue: the count, the last time it was
  seen, the users affected and the totals per release. Outpost groups a batch first, then updates all of
  its issues and totals in one statement.
- **A bad row** makes the batch fail. Outpost then retries it row by row and drops only the bad one.

Events, logs, transactions and spans live in tables partitioned by week. Cleaning up old data mostly means
dropping whole partitions, which frees the disk at once. Only the week that contains the cutoff needs rows
deleted.

## Searching without a search engine

Log messages have a trigram index (`pg_trgm`), so a search for part of a word does not read the whole
table. Attributes are stored as JSONB with a GIN index.

That index had a catch. Someone who types `user.id=42` does not know whether the SDK sent a number or a
string. Comparing as text matches both, but no index can serve it, and a filter that matched one record
in a thousand took 11 times as long as the unfiltered page. Outpost now asks for the number 42 or the
string "42", which the index answers.

Latency percentiles are calculated from the raw transactions each time you open the page. We keep no
rollups for them, because hourly p95 values cannot be combined into a daily p95. The cost is a cap: the
Performance page looks back 30 days at most.

## Coordinating without Redis

Only one Outpost process runs at a time, so caches and live log streams can stay in its memory. Where two
workers could collide, such as two batches that update the same issue, they take a PostgreSQL advisory
lock. Source maps are rows in the database, so a database backup includes them.

## What we measured

We ran these on a 14-core laptop, with 4 CPUs for Outpost, 3 for PostgreSQL, a 2 GB heap and small error
events. The database wrote durably, with default settings apart from `random_page_cost`.

| Test | Result |
| --- | --- |
| 5,000 errors a second for 31.7 minutes | All 9.5 million stored, none rejected or lost |
| 8,000 a second for the same time | About 6,280 a second stored, and most of the rest refused with `429`. Everything accepted was stored |
| 12 to 18 million events already stored | 6,000 a second sustained |

Two results surprised us.

**Short benchmarks flatter you.** This workload held 10,000 errors a second for 30 seconds. At 8,000 a
second it fell behind after about 8 minutes. Once the indexes no longer fit in PostgreSQL's memory, every
insert touched pages on disk, and the write-ahead log grew from about 2 KB to 13 KB per event.

**A cached query plan can cost more than any missing component.** Outpost looks up each batch to skip
events it already stored. If PostgreSQL had analyzed a new weekly partition while it was still empty, it
kept a plan that scanned the whole partition for every event. Throughput fell by up to 12 times. Outpost
now has PostgreSQL plan that lookup afresh for large batches.

The [full report](https://github.com/skolldev/outpost/blob/main/docs/performance/ingest-readiness-2026-12-20.md)
has the method, the raw results and the runs we discarded. On a small server the numbers are lower, and
[Hardware requirements](/docs/guides/running/hardware-requirements/) has those.

## Where this design stops

- **One instance.** You cannot add a second one for availability or throughput. An upgrade interrupts
  ingest for a moment.
- **Accepted is not saved.** A crash loses what is queued.
- **Index writes set the limit.** The more you store, the more each insert costs. A shorter
  [retention period](/docs/guides/running/set-data-retention/) or more memory for PostgreSQL should help. We have
  not measured by how much.
- **Reports over months of raw data** are slow here, and are what ClickHouse is for.

If you reach those limits, you want the larger stack. Until then, there is one database to back up and one
process to restart.

[Architecture and deployment](/docs/learn/architecture/) describes the running system, and
[Run Outpost](/docs/quick-starts/run-outpost/) starts one with Docker Compose.

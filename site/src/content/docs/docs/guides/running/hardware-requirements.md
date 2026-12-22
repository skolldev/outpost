---
title: Hardware requirements
seoTitle: Hardware Requirements for Self-Hosted Error Tracking
description: How much memory, CPU and disk Outpost and PostgreSQL need, measured on 1 GB, 2 GB and 4 GB server sizes.
sidebar:
  order: 0
---

Start with **2 GB of memory and 2 CPUs** for Outpost and PostgreSQL together, on an SSD. Give the Outpost
container at least 1 GB. How much disk you need depends on how much telemetry you keep.

## What we measured

We ran Outpost 0.6.0 and PostgreSQL 17 with default settings, and limited the memory of each: 1 GB + 512 MB
means 1 GB for Outpost and 512 MB for PostgreSQL. Each request carried one error, a batch of 20 log records, or
a trace. For scale, 10 requests a second is 864,000 a day.

| Requests a second | 512 MB + 256 MB, 1 CPU | 1 GB + 512 MB, 2 CPUs | 2 GB + 1 GB, 2 CPUs |
| ----------------- | ---------------------- | --------------------- | ------------------- |
| None              | 278 MB                 | 282 MB                | 312 MB              |
| 10                | 351 MB                 | 338 MB                | 373 MB              |
| 200               | 391 MB                 | 391 MB                | 413 MB              |
| 800               | 499 MB                 | 492 MB                | 519 MB              |
| 2,000             | **stopped working**    | 530 MB                | 571 MB              |

The figures are the peak memory of each container, added together. Your operating system needs memory on top.
Except where Outpost stopped, it stored everything without falling behind.

This was a fast laptop, so expect lower rates from a small VPS. When we held each container of the 1 GB + 512 MB
setup to half a CPU, Outpost still kept up with 200 requests a second. At 800 it fell behind and caught up 5 seconds after
the load ended.

The runs were short, started with an empty database and had nobody using the UI. The
[setup, raw results and scripts](https://github.com/skolldev/outpost/blob/main/site/benchmarks/hardware-2026-12-21/README.md)
are in the repository.

## When more arrives than Outpost can store

Outpost queues up to [50,000 requests](/docs/reference/limits/#ingest), then answers `429` so that SDKs back off.
With 1 GB for Outpost and half a CPU, 2,000 requests a second filled the queue. Outpost refused most of
the rest, used at most 743 MB, and stored the backlog within 38 seconds.

:::until{version="next"}
With 512 MB for Outpost, the same load ran Java out of memory. The container kept running but stopped storing
telemetry, and Docker did not restart it. If that happens, the log contains `OutOfMemoryError`. Restart Outpost,
which loses what was queued, and raise its limit to 1 GB:

```bash
docker compose restart outpost
```
:::

:::since{version="next"}
Outpost limits [open connections](/docs/reference/limits/#open-connections) and the telemetry it processes at once to
what its memory allows. With those limits and 512 MB for Outpost, Java did not run out of memory under the same load.
Outpost accepted more than half of the requests and stored all of those. The others failed.

Outpost with 512 MB also worked through a full queue of 50,000 requests after we had frozen the database for 70
seconds. That still leaves little memory to spare. If Java does run out, Outpost exits, which loses what was queued.
Docker starts it again only if the container has a [restart policy](/docs/guides/running/upgrade/#restart-policy). If the
log contains `OutOfMemoryError`, raise the limit to 1 GB.
:::

Java uses up to a quarter of the container's memory limit for its heap, or a quarter of the server's memory when
the container has no limit.

## Disk

These sizes include indexes. They come from the demo data, which varies like real telemetry, and from repetitive
test data.

| Telemetry            | Disk for one million |
| -------------------- | -------------------- |
| Errors               | 4 to 5 GB            |
| Log records          | 0.6 to 1 GB          |
| Transactions         | 0.9 to 2 GB          |
| Spans                | about 0.4 GB         |

Larger stack traces, more breadcrumbs and more log attributes take more. Tracing usually adds the most rows, because
each transaction has several spans. To plan for your own data, [estimate storage
requirements](/docs/guides/running/estimate-storage/) from a week of traffic, and
[set data retention](/docs/guides/running/set-data-retention/) to limit it.

## When to use a larger server

- **The queue keeps growing** in normal traffic. [Check system health](/docs/guides/running/check-system-health/)
  shows it. Add CPU.
- **Ingest slows down as you store more.** More memory for PostgreSQL or a shorter retention period should help.
  [Longer runs](/docs/reference/benchmarks/#longer-runs) show the effect.

A second Outpost instance is not an option, because [only one can run](/docs/learn/architecture/).

## Next

- [Deploy with Docker Compose](/docs/guides/running/deploy-docker-compose/)
- [Estimate storage requirements](/docs/guides/running/estimate-storage/)
- [Ingest benchmarks](/docs/reference/benchmarks/)

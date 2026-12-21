# Outpost 0.6.0 on small servers, 21 December 2026

These runs answer how much memory, CPU and disk a small installation needs. The
[hardware requirements guide](https://getoutpost.dev/docs/guides/running/hardware-requirements/) quotes them.

## Setup

The published image `ghcr.io/skolldev/outpost:0.6.0` and `postgres:17-alpine`, both with their default
settings, in Docker on an Apple M3 Max laptop. No JVM options were set, so the heap is a quarter of the
container's memory. Both containers shared the same CPUs. The load generator ran on six others.

| Server | CPUs | Outpost limit | PostgreSQL limit | Left for the system |
| ------ | ---- | ------------- | ---------------- | ------------------- |
| 1 GB   | 1    | 512 MB        | 256 MB           | 256 MB              |
| 2 GB   | 2    | 1 GB          | 512 MB           | 512 MB              |
| 4 GB   | 2    | 2 GB          | 1 GB             | 1 GB                |

Swap was off. The 2 GB server also ran with half a CPU for each container, to see it fall behind.

**Load.** Each request is one Sentry envelope: 40% one error with 25 frames and 15 breadcrumbs, 20% 20 log
records, 30% a transaction with 5 spans, 10% 11 streamed spans. The average body is 11 KB. A request stores about
7 rows. Each server got 10 requests a second for 30 seconds, then 200 and 800 for 20 seconds each, then 2,000 for
30 seconds.

**Memory** is what `docker stats` shows: usage without the file cache that the kernel can drop. The tables give
the highest half-second sample of each step.

## Results

### 1 GB

Ready after 6.8 s.

| Requests/s | Accepted | Refused with `429` | Failed or not sent | Outpost memory | PostgreSQL memory | CPUs used, Outpost + PostgreSQL | Peak queue | Caught up after |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| idle | | | | 230 MB | 48 MB | 0.04 + 0.00 | | |
| 10 | 300 | 0 | 0 | 293 MB | 58 MB | 0.35 + 0.01 | 1 | 0.0 s |
| 200 | 4,000 | 0 | 0 | 302 MB | 89 MB | 0.46 + 0.15 | 1 | 0.0 s |
| 800 | 16,000 | 0 | 0 | 321 MB | 178 MB | 0.65 + 0.32 | 17 | 0.0 s |
| 2,000 | 17,837 | 0 | 42,163 | 460 MB | 179 MB | 0.97 + 0.01 | 14,636 | never, `OutOfMemoryError` |

The overload failed the same way in four runs out of four. The container kept running, but either stopped answering or
answered without storing anything.

### 2 GB

Ready after 3.0 s.

| Requests/s | Accepted | Refused with `429` | Failed or not sent | Outpost memory | PostgreSQL memory | CPUs used, Outpost + PostgreSQL | Peak queue | Caught up after |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| idle | | | | 234 MB | 48 MB | 0.05 + 0.01 | | |
| 10 | 300 | 0 | 0 | 282 MB | 56 MB | 0.42 + 0.02 | 0 | 0.0 s |
| 200 | 4,000 | 0 | 0 | 301 MB | 90 MB | 0.47 + 0.16 | 1 | 0.0 s |
| 800 | 16,000 | 0 | 0 | 309 MB | 183 MB | 0.69 + 0.43 | 1 | 0.0 s |
| 2,000 | 60,000 | 0 | 0 | 345 MB | 185 MB | 1.06 + 0.65 | 37 | 0.0 s |

### 4 GB

Ready after 3.3 s.

| Requests/s | Accepted | Refused with `429` | Failed or not sent | Outpost memory | PostgreSQL memory | CPUs used, Outpost + PostgreSQL | Peak queue | Caught up after |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| idle | | | | 264 MB | 48 MB | 0.06 + 0.01 | | |
| 10 | 300 | 0 | 0 | 317 MB | 56 MB | 0.38 + 0.02 | 1 | 0.0 s |
| 200 | 4,000 | 0 | 0 | 323 MB | 90 MB | 0.50 + 0.16 | 1 | 0.0 s |
| 800 | 16,000 | 0 | 0 | 331 MB | 188 MB | 0.82 + 0.44 | 6 | 0.0 s |
| 2,000 | 60,000 | 0 | 0 | 371 MB | 200 MB | 1.05 + 0.67 | 86 | 0.0 s |

### 2 GB, half a CPU per container

Ready after 18.2 s.

| Requests/s | Accepted | Refused with `429` | Failed or not sent | Outpost memory | PostgreSQL memory | CPUs used, Outpost + PostgreSQL | Peak queue | Caught up after |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| idle | | | | 235 MB | 48 MB | 0.04 + 0.00 | | |
| 10 | 300 | 0 | 0 | 285 MB | 57 MB | 0.34 + 0.01 | 0 | 0.0 s |
| 200 | 4,000 | 0 | 0 | 303 MB | 90 MB | 0.45 + 0.12 | 16 | 0.0 s |
| 800 | 16,000 | 0 | 0 | 498 MB | 190 MB | 0.49 + 0.13 | 5,926 | 5.0 s |
| 2,000 | 51,835 | 7,362 | 803 | 743 MB | 196 MB | 0.49 + 0.14 | 50,000 | 37.8 s |

## Disk

Table and index sizes divided by stored rows, from `storage.py`. "Synthetic" is the load above. "Demo" is the output of
[`demo/seed`](../../../demo/seed/README.md), which varies like real telemetry.

| Table | Synthetic rows | Bytes per row | Demo rows | Bytes per row |
| --- | ---: | ---: | ---: | ---: |
| `event` | 28,066 | 5,292 | 17,203 | 4,412 |
| `log_record` | 280,480 | 641 | 482,036 | 1,043 |
| `txn` | 27,988 | 892 | 138,906 | 2,009 |
| `span` | 175,325 | 418 | 445,929 | 446 |

## Limits of these runs

- **Laptop cores are much faster than most VPS cores**, and so is the disk. Expect lower rates on a small VPS. The
  memory figures depend much less on the processor.
- **The steps are short and the database started empty.** Ingest slows down as the database grows, as the
  [31-minute runs](../../../docs/performance/ingest-readiness-2026-12-20.md#5-sustained-load) show.
- **One run per server size**, with one project, and nobody using the UI at the same time.
- x86 servers, slow disks and managed PostgreSQL were not tested.

## Reproduce

Needs Docker with 14 CPUs, Python 3 and a JDK 25. Run one script at a time. Both remove their containers at the end.

```sh
python3 measure.py
python3 storage.py
```

`measure.py` takes about twelve minutes and writes [`results.json`](results.json). `storage.py` writes
[`storage.json`](storage.json). For other CPUs, change `PROFILES` and `LOAD_CPUS` in `measure.py`.

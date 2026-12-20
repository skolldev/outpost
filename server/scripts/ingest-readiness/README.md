# Ingest readiness harness

Measures the ingest path with durable PostgreSQL on the production runtime image. It was written for the review in
[`docs/performance/ingest-readiness-2026-12-20.md`](../../../docs/performance/ingest-readiness-2026-12-20.md). Opt-in, never run by
`./gradlew check`. Needs Docker, Python 3 and a JDK 25.

| Container | Image | CPUs | Configuration |
| --- | --- | --- | --- |
| `or-app` | `ghcr.io/skolldev/outpost:0.5.0` with the jar under test mounted over `/app/app.jar` | 0-3 | `-Xmx2g`, 3 GB memory limit, all `outpost.*` settings at their defaults |
| `or-pg` | `postgres:17-alpine` | 4-6 | The command in `docker-compose.yml` (`random_page_cost=1.1`), a named volume, `fsync` and `synchronous_commit` on |
| `or-load` | the same runtime image | 7-13 | `LoadGenerator`, open or closed loop |
| `or-probe` | `postgres:17-alpine` | 7-13 | `psql` and spool listings for the samples |

## Build the variants

```bash
export WORK=/private/tmp/outpost-readiness
mkdir -p $WORK/jars $WORK/load
javac -d $WORK/load LoadGenerator.java ../../src/test/java/dev/outpost/support/EnvelopeFactory.java
```

Each variant is a `bootJar` of `e4d5fc18` (A), copied to `$WORK/jars/<variant>.jar`, with these files replaced from the working tree:

| Variant | Replaced |
| --- | --- |
| A | nothing |
| B | `EnvelopeParser.java` |
| C | `EventStore.java` as submitted (without the replanned probe) |
| D | both, as submitted |
| E | both, with the replanned duplicate probe |

## Run

Run one script at a time, from this directory. Results go to `$WORK/evidence/results.jsonl`, one line per run, with one-second samples in
`$WORK/evidence/runs/`. `python3 summarize.py $WORK/evidence/results.jsonl` prints medians and ranges.

| Script | Question |
| --- | --- |
| `./run-differential.sh` | Do the old and new store and parser agree on random input? |
| `python3 variants.py 3` | What does each change contribute? Bursts through drain, and 1,000/s |
| `python3 capacity.py 2` | What rate can each variant sustain for 30 s without a backlog? |
| `python3 matrix.py 3` | Which workloads gain, and does any regress? |
| `python3 soak.py` | Does 80 % of capacity hold for over 30 minutes? |
| `python3 failures.py` | What happens when the database stalls, dies or slows, and when the process is stopped or killed? |
| `python3 rollover.py` | Does a partition analyzed while empty pin a slow duplicate probe? |
| `python3 rollover_sql.py` | The same, for the probe alone in SQL (needs the containers up) |
| `python3 grown.py A:3000,4000 E:5000,6000` | What can each variant sustain on the database the last soak left behind? |
| `python3 fkscan.py` | How often is the foreign key on `issue` checked? |

A run is marked invalid when the load generator shed requests or used over 85 % of its CPUs, a status other than 200 or 429 came back,
rows were dropped, or stored rows, issue counts and both rollups disagree. The scripts remove the `or-*` containers and volumes they create.

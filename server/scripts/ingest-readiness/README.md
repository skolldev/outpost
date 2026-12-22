# Ingest readiness harness

Measures the ingest path with durable PostgreSQL on the production runtime image. Opt-in, never run by `./gradlew check`. Needs Docker
with 14 CPUs, Python 3 and a JDK 25.

To learn whether a branch changes ingest performance, use [`compare.py`](#compare-a-branch-with-its-base). The other scripts were written
for the review in [`docs/performance/ingest-readiness-2026-12-20.md`](../../../docs/performance/ingest-readiness-2026-12-20.md) and measure
[that review's variants](#build-the-variants).

| Container | Image | CPUs | Configuration |
| --- | --- | --- | --- |
| `<name>-app` | `ghcr.io/skolldev/outpost:0.5.0` with the jar under test mounted over `/app/app.jar` | 0-3 | `-Xmx2g`, 3 GB memory limit, all `outpost.*` settings at their defaults |
| `<name>-pg` | `postgres:17-alpine` | 4-6 | The command in `docker-compose.yml` (`random_page_cost=1.1`), a named volume, `fsync` and `synchronous_commit` on |
| `<name>-load` | the same runtime image | 7-13 | `LoadGenerator`, open or closed loop |
| `<name>-probe` | `postgres:17-alpine` | 7-13 | `psql` and spool listings for the samples |

`<name>` is random for each run of `compare.py`. For the other scripts it is derived from the path of the checkout, so that `grown.py` finds
what `soak.py` left behind; set `BENCH_NAME` to choose it. Docker picks free host ports.

## Compare a branch with its base

```bash
python3 compare.py
```

This builds the current commit (`head`) and its merge base with `origin/main` (`base`), each from an export of the tracked files, and
measures them in alternation. Pass another ref to compare with that: `python3 compare.py HEAD~1`. Fetch first, and commit first: the script
does neither, and measures only what is committed.

| Workload | Traffic | Measured |
| --- | --- | --- |
| `burst-50-issues` | 45,000 error Events over 50 Issues, as fast as 64 clients can send | rows stored per second, until the backlog is drained |
| `burst-new-issues` | 40,000 error Events, each a new Issue | the same |
| `mixed-4-projects` | 40,000 envelopes of errors, logs, transactions and streamed Spans over 4 Projects | the same |
| `streamed-spans` | 35,000 envelopes of 10 streamed Spans | the same |
| `steady-300` | 300 error Events per second for 15 s | median response time, and CPU time of Outpost and PostgreSQL per stored row |

In each round, every workload starts both versions, one directly after the other, and the order swaps every round. Each start gets a fresh
database and JVM, is warmed up with the same kind of traffic, and then runs the workload three times (`--passes`). The change in the table is
the mean over the rounds (`--rounds`, default 6) of head against base in the same round, with its 95% margin. A change inside the margin is
reported as no change beyond the margin.

A commit compared with itself on a 14-core Mac, with 6 of 180 runs left out as disturbed:

```
workload          metric                 base     head  change, 95% margin  rounds  verdict
burst-50-issues   rows stored/s        10,909   10,922  -0.5% ± 1.5%             6  no change beyond the margin
burst-new-issues  rows stored/s         6,192    6,169  -0.5% ± 1.1%             6  no change beyond the margin
mixed-4-projects  rows stored/s        52,282   52,243  +0.4% ± 2.2%             6  no change beyond the margin
streamed-spans    rows stored/s        46,072   45,967  -4.9% ± 10.6%            6  no change beyond the margin
steady-300        response p50, ms       0.95     0.95  +0.4% ± 1.1%             6  no change beyond the margin
steady-300        CPU us per row        2,025    2,042  +0.7% ± 2.5%             6  no change beyond the margin
```

| Command | Duration | Use |
| --- | --- | --- |
| `compare.py` | 42 minutes | the answer for a pull request |
| `compare.py --workload streamed-spans` | about 9 minutes | one workload, which can be repeated; add `--rounds` or `--passes` for a smaller margin |
| `compare.py --rounds 2 --passes 1` | about 9 minutes | checks that both versions run; the margin is too wide to conclude anything |
| `compare.py --statements` | 4 minutes | time per SQL statement for each version, from `pg_stat_statements` |

Results stay in the temporary directory that the first lines name. `python3 summarize.py <directory>/evidence/results.jsonl` prints every
metric. The containers, volumes, network, exports and jars are removed at the end, and also after Ctrl-C or `kill`. After `kill -9`, remove
what `docker ps -a`, `docker volume ls` and `docker network ls` list under the name from the first lines.

### Limits

- **Keep the machine quiet.** The script measures the CPU time that everything else used during each run. A run beside more than half a CPU of
  other work, compared with the quietest run of its workload, is left out and listed. Work that lasts for the whole comparison is not
  noticed, and too many runs left out widen the margin. A second `compare.py` waits for the first.
- **A row can land beyond its margin by chance.** For one row the chance is 5%, for at least one of the six it is 26%. Repeat such a row with
  `--workload` before believing it. That measures the same thing as the full table, because workloads never share a JVM.
- **`streamed-spans` can meet a slow start.** One of the twelve starts behind the table above stored Spans about 27% slower until it was
  stopped, with nothing else running. It alone explains the ±10.6%; without its round the margin is ±1.3%. If the margin is wide, look for
  such a start in the output and repeat with `--workload streamed-spans --rounds 10`.
- **"No change beyond the margin" is not "no change".** It rules out only a change larger than the margin.
- **Invalid runs do not count.** They are listed under the table with their reason, and the same pass of the other version is left out too, as
  for disturbed runs. If only `head` has invalid runs, look into that first: it may be losing data.
- **The jar is compared, not the image.** Both versions run on the same published runtime image, so a change to the `Dockerfile` or to JVM
  options is not measured. Set `RUNTIME_IMAGE` and `HEAP` to change them for both.
- **The database starts empty.** A cost that only shows on large tables does not appear here.
- **`--statements` has no margin.** It runs each workload once per version. Its times include planning and waiting for locks, but not the
  commit, and `pg_stat_statements` itself slows PostgreSQL down.

`python3 -m unittest test_compare.py` tests the arithmetic.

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
rows were dropped, the stored rows are not the ones acknowledged, or stored rows, issue counts and both rollups disagree. The scripts remove the
containers, volumes and network they create, except `soak.py` and `grown.py`, which leave them for `grown.py` and inspection.

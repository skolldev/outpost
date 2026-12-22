#!/usr/bin/env python3
"""Does this branch change ingest performance compared with its base? See README.md in this directory."""
import argparse, collections, ctypes, fcntl, json, math, os, secrets, shutil, signal, statistics, subprocess, sys, tempfile, time

sys.dont_write_bytecode = True
HERE = os.path.dirname(os.path.abspath(__file__))
EXPORTED = ("server", "docs", "docker-compose.yml", ".claude/agents", "ui/package.json")
LOCK = "/tmp/outpost-ingest-compare.lock"
VERSIONS = ("base", "head")
# Closed-loop counts stay below outpost.ingest.queue-capacity (50,000), so a slower version is never spared work by rejecting envelopes.
WORKLOADS = {
    "burst-50-issues": ({"mode": "closed", "count": 45000}, 1),
    "burst-new-issues": ({"mode": "closed", "count": 40000, "fingerprints": 0}, 1),
    "mixed-4-projects": ({"mode": "closed", "count": 40000, "mixed": "true"}, 4),
    "streamed-spans": ({"mode": "closed", "count": 35000, "mixed": "true", "dice": 0.95}, 1),
    "steady-300": ({"mode": "open", "rate": 300, "seconds": 15}, 1)}
THROUGHPUT = ("rows stored/s", "higher", lambda r: r["stored_per_s"])
LATENCY = ("response p50, ms", "lower", lambda r: r["p50_ms"])
CPU = ("CPU us per row", "lower", lambda r: r["app_cpu_us_per_row"] + r["pg_cpu_us_per_row"])
METRICS = {name: (LATENCY, CPU) if name == "steady-300" else (THROUGHPUT,) for name in WORKLOADS}
DISTURBED_CPUS = 0.5
T95 = (12.706, 4.303, 3.182, 2.776, 2.571, 2.447, 2.365, 2.306, 2.262, 2.228, 2.201, 2.179, 2.160, 2.145, 2.131, 2.120, 2.110, 2.101, 2.093, 2.086)


def margin95(changes):
    return T95[min(len(changes) - 1, len(T95)) - 1] * statistics.stdev(changes) / math.sqrt(len(changes))


def uncounted(run):
    return run["invalid"] + run.get("disturbed", [])


def mark_disturbed(results):
    """Compares the CPU time spent outside the benchmark with the quietest run of the same workload. It ignores the results, so it cannot favour a version."""
    for workload in {key[2] for key in results}:
        runs = [run for key, run in results.items() if key[2] == workload and "elsewhere_s" in run]
        quietest = min((run["elsewhere_s"] for run in runs), default=0)
        for run in runs:
            run["elsewhere_cpus"] = (run["elsewhere_s"] - quietest) / run["took_s"]
            run["disturbed"] = [f"disturbed: other work used {run['elsewhere_cpus']:.1f} CPUs"] if run["elsewhere_cpus"] > DISTURBED_CPUS else []


def paired(results, workload, value):
    """One (base, head) pair per round. A run counts only when the same pass counts for both versions, because the first pass after a start is slower."""
    pairs = []
    for n in sorted({key[0] for key in results}):
        both = [(results.get((n, "base", workload, p)), results.get((n, "head", workload, p))) for p in sorted({key[3] for key in results})]
        both = [(b, h) for b, h in both if b and h and not uncounted(b) and not uncounted(h)]
        if both:
            pairs.append(tuple(statistics.mean(value(run) for run in side) for side in zip(*both)))
    return pairs


def judge(pairs, better):
    changes = [100 * (head / base - 1) for base, head in pairs]
    if len(changes) < 2:
        return None, None, "not enough valid rounds"
    change, margin = statistics.mean(changes), margin95(changes)
    if abs(change) <= margin:
        return change, margin, "no change beyond the margin"
    return change, margin, ("head looks better" if (change > 0) == (better == "higher") else "head looks WORSE") + ", repeat to confirm"


def print_comparison(results, workloads):
    print(f"\n{'workload':<18}{'metric':<18}{'base':>9}{'head':>9}  {'change, 95% margin':<20}{'rounds':>6}  verdict")
    for workload in workloads:
        for metric, better, value in METRICS[workload]:
            pairs = paired(results, workload, value)
            change, margin, verdict = judge(pairs, better)
            medians = [f"{statistics.median(side):,.{0 if side[0] >= 100 else 2}f}" for side in zip(*pairs)] or ["-", "-"]
            measured = "-" if change is None else f"{change:+.1f}% ± {margin:.1f}%"
            print(f"{workload:<18}{metric:<18}{medians[0]:>9}{medians[1]:>9}  {measured:<20}{len(pairs):>6}  {verdict}")
    rows = sum(len(METRICS[workload]) for workload in workloads)
    print(f"\nEach row has a 5% chance of landing beyond its margin without a real change, so {1 - 0.95 ** rows:.0%} for at least one of {rows}. Repeat such a row with --workload.")
    print_uncounted(results)


def print_uncounted(results):
    left_out = [(key, uncounted(run)) for key, run in results.items() if uncounted(run)]
    if left_out:
        print(f"\nNOT COUNTED: {len(left_out)} of {len(results)} runs. The same pass of the other version was left out with each.")
        for (n, version, workload, p), reasons in left_out:
            print(f"  round {n + 1} {version} {workload} pass {p + 1}: {'; '.join(reasons)}")
    rejected = collections.Counter()
    for (_, version, workload, _), run in results.items():
        rejected[version, workload] += run.get("statuses", {}).get("429", 0)
    for (version, workload), count in rejected.items():
        if count:
            print(f"NOTE: {version} rejected {count} envelopes with 429 in {workload}, so the two versions did not store the same work.")


def git(*args):
    done = subprocess.run(["git", "-C", HERE, *args], capture_output=True, text=True)
    if done.returncode:
        raise SystemExit(f"git {' '.join(args)}: {done.stderr.strip() or 'found nothing'}")
    return done.stdout.strip()


def build_jar(commit, name, work):
    """Builds from an export of the tracked files, so nothing from the checkout, its build output included, gets into the jar."""
    root = git("rev-parse", "--show-toplevel")
    source, jar, log = f"{work}/build/{name}", f"{work}/jars/{name}.jar", f"{work}/build-{name}.log"
    os.makedirs(source)
    paths = [path for path in EXPORTED if git("-C", root, "ls-tree", "--name-only", commit, path)]
    subprocess.run(["git", "-C", root, "archive", "--format=tar", "-o", f"{source}.tar", commit, *paths], check=True)
    subprocess.run(["tar", "-xf", f"{source}.tar", "-C", source], check=True)
    print(f"building {name} {commit[:10]}", flush=True)
    with open(log, "w") as out:
        if subprocess.run(["./gradlew", "--no-daemon", "bootJar"], cwd=f"{source}/server", stdout=out, stderr=subprocess.STDOUT).returncode:
            raise SystemExit(f"could not build {name} {commit[:10]}, see {log}")
    os.makedirs(os.path.dirname(jar), exist_ok=True)
    shutil.copy(f"{source}/server/build/libs/outpost.jar", jar)
    return jar


def build_load_generator(work):
    factory = os.path.join(HERE, "../../src/test/java/dev/outpost/support/EnvelopeFactory.java")
    subprocess.run(["javac", "-d", f"{work}/load", os.path.join(HERE, "LoadGenerator.java"), factory], check=True)


def host_busy_s():
    """CPU seconds the whole machine has spent since it started. On macOS that includes Docker's virtual machine."""
    tick = os.sysconf("SC_CLK_TCK")
    if sys.platform == "darwin":
        libc, ticks, size = ctypes.CDLL(None), (ctypes.c_uint32 * 4)(), ctypes.c_uint32(4)
        if libc.host_statistics(libc.mach_host_self(), 3, ticks, ctypes.byref(size)):
            raise RuntimeError("host_statistics failed")
        user, system, _, nice = ticks
        return (user + system + nice) / tick
    with open("/proc/stat") as f:
        user, nice, system, _, _, irq, softirq, steal = map(int, f.readline().split()[1:9])
    return (user + nice + system + irq + softirq + steal) / tick


def elsewhere_s():
    from harness import APP, PG, container_stats
    return host_busy_s() - container_stats(APP)["cpu_s"] - container_stats(PG)["cpu_s"]


def start(version, jar, workload, pg_args=()):
    """A fresh database and JVM that serves only this workload: in a JVM shared with the other workloads, several starts stored Spans about 10% slower."""
    from harness import Bench
    bench = Bench(version, jar=jar, pg_args=pg_args).up()
    traffic = {k: v for k, v in WORKLOADS[workload][0].items() if k not in ("mode", "count", "rate", "seconds")}
    bench.load({"mode": "closed", "count": 30000, **traffic})
    bench.idle()
    return bench


def attempt(bench, workload, **kw):
    opts, projects = WORKLOADS[workload]
    try:
        elsewhere, began = elsewhere_s(), time.time()
        run = bench.run(workload, opts, projects=projects, **kw)
        return run | {"elsewhere_s": elsewhere_s() - elsewhere, "took_s": time.time() - began}
    except Exception as e:
        print(f"FAILED {bench.variant} {workload}: {e}", flush=True)
        return {"invalid": [f"failed: {e}"], "failed": True}


def measure(jars, workloads, rounds, passes, results):
    began = time.time()
    for n in range(rounds):
        for workload in workloads:
            for version in VERSIONS if n % 2 == 0 else VERSIONS[::-1]:
                bench = start(version, jars[version], workload)
                for p in range(passes):
                    results[n, version, workload, p] = attempt(bench, workload)
                    if results[n, version, workload, p].get("failed"):
                        results.update({(n, version, workload, q): {"invalid": ["not run after the failure before it"]} for q in range(p + 1, passes)})
                        break
        spent = (time.time() - began) / 60
        print(f"round {n + 1} of {rounds} done after {spent:.0f} min, about {spent / (n + 1) * (rounds - n - 1):.0f} min left", flush=True)


STATEMENTS = """SELECT calls, total_exec_time + total_plan_time, regexp_replace(query, '\\s+', ' ', 'g') FROM pg_stat_statements s
JOIN pg_database d ON d.oid = s.dbid WHERE d.datname = 'outpost'"""


def statement_times(bench, workload):
    bench.reset()
    bench.sql.ask("SELECT pg_stat_statements_reset()")
    run = attempt(bench, workload, reset=False)
    times = {}
    if run["invalid"]:
        return times
    thousands = sum(run["stored"].values()) / 1000
    for row in bench.sql.ask(STATEMENTS):
        calls, ms, query = row.split("\t", 2)
        seen = times.setdefault(query.strip(), [0, 0.0])
        seen[0] += int(calls)
        seen[1] += float(ms) / thousands
    return times


def measure_statements(jars, workloads, work):
    found = {workload: {} for workload in workloads}
    for workload in workloads:
        for version in VERSIONS:
            bench = start(version, jars[version], workload, ("-c", "shared_preload_libraries=pg_stat_statements", "-c", "pg_stat_statements.track_planning=on"))
            bench.sql.ask("CREATE EXTENSION pg_stat_statements")
            found[workload][version] = statement_times(bench, workload)
    with open(f"{work}/statements.json", "w") as f:
        json.dump(found, f, indent=1)
    for workload, by_version in found.items():
        print_statements(workload, *(by_version.get(version, {}) for version in VERSIONS))
    print(f"\nFull statement text: {work}/statements.json")
    print("One run per version, so there is no margin: use this to see where time goes, and compare.py without --statements to see whether it changed.")


def print_statements(workload, base, head, top=10):
    print(f"\n{workload}: PostgreSQL time in ms per 1,000 stored rows")
    for version, times in zip(VERSIONS, (base, head)):
        if not times:
            print(f"  {version} has no valid run")
    print(f"{'base':>9}{'head':>9}{'calls':>9}{'calls':>9}  statement")
    total = [sum(ms for _, ms in times.values()) for times in (base, head)]
    ranked = sorted({**base, **head}, key=lambda q: -max(base.get(q, (0, 0))[1], head.get(q, (0, 0))[1]))
    cell = lambda times, q, i, digits: f"{times[q][i]:,.{digits}f}" if q in times else "-"
    for q in ranked[:top]:
        text = q if len(q) <= 110 else q[:107] + "..."
        print(f"{cell(base, q, 1, 3):>9}{cell(head, q, 1, 3):>9}{cell(base, q, 0, 0):>9}{cell(head, q, 0, 0):>9}  {text}")
    print(f"{total[0]:>9.3f}{total[1]:>9.3f}{'':>18}  all {len(ranked)} statements")


def leftovers(name):
    listings = (("ps", "-a", "--format", "{{.Names}}"), ("volume", "ls", "--format", "{{.Name}}"), ("network", "ls", "--format", "{{.Name}}"))
    return [line for args in listings for line in subprocess.run(["docker", *args], capture_output=True, text=True).stdout.split() if line.startswith(name)]


def clean_up(work, name):
    for s in (signal.SIGINT, signal.SIGTERM, signal.SIGHUP):
        signal.signal(s, signal.SIG_IGN)
    from harness import Bench
    Bench("head").down()
    for part in ("build", "jars", "load"):
        shutil.rmtree(f"{work}/{part}", ignore_errors=True)
    left = leftovers(name)
    if left:
        print(f"NOT REMOVED, remove by hand: {', '.join(left)}", flush=True)


def one_at_a_time():
    lock = open(LOCK, "a")
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        print("waiting for another compare.py on this machine to finish", flush=True)
        fcntl.flock(lock, fcntl.LOCK_EX)
    return lock


def at_least(low):
    def parse(text):
        if int(text) < low:
            raise argparse.ArgumentTypeError(f"must be at least {low}")
        return int(text)
    return parse


def arguments():
    parser = argparse.ArgumentParser(description="Compares the ingest performance of the current commit with its merge base.")
    parser.add_argument("base", nargs="?", default="origin/main", help="ref whose merge base with HEAD is the baseline (default: %(default)s)")
    parser.add_argument("--rounds", type=at_least(2), default=6, help="starts of each version for each workload (default: %(default)s)")
    parser.add_argument("--passes", type=at_least(1), default=3, help="runs per start (default: %(default)s)")
    parser.add_argument("--workload", action="append", choices=WORKLOADS, help="measure only this workload, may be repeated")
    parser.add_argument("--statements", action="store_true", help="report time per SQL statement instead, from one run per workload and version")
    return parser.parse_args()


def main():
    args = arguments()
    workloads = [w for w in WORKLOADS if not args.workload or w in args.workload]
    head = git("rev-parse", "HEAD")
    base = git("merge-base", args.base, "HEAD")
    if git("status", "--porcelain", "--", "../.."):
        print("NOTE: server/ has uncommitted changes. They are not measured, only commits are.")
    lock = one_at_a_time()
    work = tempfile.mkdtemp(prefix="outpost-ingest-compare-")
    name = f"or-{secrets.token_hex(4)}"
    os.environ.update(WORK=work, EVIDENCE=f"{work}/evidence", BENCH_NAME=name)
    print(f"base {base[:10]}  head {head[:10]}  containers {name}-*  results {work}  load average {os.getloadavg()[0]:.1f}", flush=True)
    if base == head:
        print("base and head are the same commit, so this measures the noise of the comparison")
    signal.signal(signal.SIGTERM, signal.default_int_handler)
    signal.signal(signal.SIGHUP, signal.default_int_handler)
    results, stopped = {}, False
    try:
        jars = {"head": build_jar(head, "head", work)}
        jars["base"] = jars["head"] if base == head else build_jar(base, "base", work)
        build_load_generator(work)
        if args.statements:
            measure_statements(jars, workloads, work)
        else:
            measure(jars, workloads, args.rounds, args.passes, results)
    except KeyboardInterrupt:
        print("\nstopped early", flush=True)
        stopped = True
    finally:
        clean_up(work, name)
        lock.close()
        if results:
            mark_disturbed(results)
            with open(f"{work}/evidence/compared.json", "w") as f:
                json.dump([dict(zip(("round", "version", "workload", "pass"), key)) | run for key, run in results.items()], f)
            print_comparison(results, workloads)
            print(f"\nEvery metric: python3 summarize.py {work}/evidence/results.jsonl")
    sys.exit(130 if stopped else 0)


if __name__ == "__main__":
    main()

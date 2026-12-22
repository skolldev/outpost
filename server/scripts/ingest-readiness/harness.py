#!/usr/bin/env python3
"""Durable, CPU-pinned ingest benchmark. See README.md in this directory."""
import gzip, hashlib, http.client, json, os, re, socket, statistics, subprocess, sys, threading, time, urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
WORK = os.environ.get("WORK", "/private/tmp/outpost-readiness")
EVIDENCE = os.environ.get("EVIDENCE", os.path.join(WORK, "evidence"))
RUNTIME = os.environ.get("RUNTIME_IMAGE", "ghcr.io/skolldev/outpost:0.5.0")
POSTGRES = "postgres:17-alpine"
NAME = os.environ.get("BENCH_NAME") or "or-" + hashlib.sha1(HERE.encode()).hexdigest()[:8]
NET, APP, PG, LOAD, PROBE, SPOOL = (f"{NAME}-{part}" for part in ("net", "app", "pg", "load", "probe", "spool"))
APP_CPUS, PG_CPUS, LOAD_CPUS = "0-3", "4-6", "7-13"
HEAP = os.environ.get("HEAP", "2g")
HOST_PORTS = {}
TABLES = ("event", "log_record", "txn", "span")


def sh(*args, check=True, **kw):
    done = subprocess.run(args, capture_output=True, text=True, **kw)
    if check and done.returncode:
        raise RuntimeError(f"{args}: {done.stderr[-2000:]}")
    return done.stdout


class UnixHTTP(http.client.HTTPConnection):
    def __init__(self):
        super().__init__("docker", timeout=20)

    def connect(self):
        self.sock = socket.socket(socket.AF_UNIX)
        self.sock.settimeout(20)
        path = "/var/run/docker.sock"
        self.sock.connect(path if os.path.exists(path) else os.path.expanduser("~/.docker/run/docker.sock"))


def container_stats(name):
    c = UnixHTTP()
    try:
        c.request("GET", f"/containers/{name}/stats?stream=false&one-shot=true")
        s = json.loads(c.getresponse().read())
        io = {}
        for e in (s.get("blkio_stats", {}).get("io_service_bytes_recursive") or []):
            io[e["op"].lower()] = io.get(e["op"].lower(), 0) + e["value"]
        return {"cpu_s": s["cpu_stats"]["cpu_usage"]["total_usage"] / 1e9, "mem": s["memory_stats"].get("usage", 0),
                "read": io.get("read", 0), "write": io.get("write", 0)}
    except Exception:
        return {}
    finally:
        c.close()


class Shell:
    """One long-lived process in the probe container that answers line by line."""

    def __init__(self, *cmd, end):
        self.p = subprocess.Popen(["docker", "exec", "-i", "-e", "PGOPTIONS=-c pg_stat_statements.track=none", PROBE, *cmd], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                  stderr=subprocess.DEVNULL, text=True, bufsize=1)
        self.end, self.lock = end, threading.Lock()

    def ask(self, text):
        with self.lock:
            self.p.stdin.write(text + "\n" + self.end + "\n")
            self.p.stdin.flush()
            lines = []
            while True:
                line = self.p.stdout.readline()
                if not line:
                    raise RuntimeError("probe shell ended")
                line = line.rstrip("\n")
                if line == "@@":
                    return lines
                lines.append(line)

    def close(self):
        self.p.kill()


def psql():
    return Shell("psql", "-qAtX", "-F", "\t", f"postgresql://outpost:outpost@{PG}/outpost", end=";\n\\echo @@")


def host_url(container_port, path):
    return f"http://127.0.0.1:{HOST_PORTS[container_port]}{path}"


def scrape():
    text = urllib.request.urlopen(host_url(9090, "/actuator/prometheus"), timeout=10).read().decode()
    out = {}
    for line in text.splitlines():
        if line[0] != "#":
            key, value = line.rsplit(" ", 1)
            out[key] = float(value)
    total = lambda prefix: sum(v for k, v in out.items() if k.startswith(prefix))
    sig = lambda name, s="error": out.get(f'outpost_ingest_{name}{{signal="{s}"}}', 0)
    pick = {"depth": out.get("outpost_ingest_queue_depth", 0), "heap": sum(v for k, v in out.items() if k.startswith('jvm_memory_used_bytes{area="heap"')),
            "live": out.get("jvm_gc_live_data_size_bytes", 0), "old_after_gc": out.get('jvm_memory_used_after_last_gc_bytes{area="heap",id="G1 Old Gen"}', 0),
            "nonheap": sum(v for k, v in out.items() if k.startswith('jvm_memory_used_bytes{area="nonheap"')),
            "alloc": out.get("jvm_gc_memory_allocated_bytes_total", 0), "gc_count": total("jvm_gc_pause_seconds_count"), "gc_sum": total("jvm_gc_pause_seconds_sum"),
            "cpu_s": out.get("process_cpu_time_ns_total", 0) / 1e9, "threads": out.get("jvm_threads_live_threads", 0),
            "hikari_active": total("hikaricp_connections_active"), "hikari_pending": total("hikaricp_connections_pending"),
            "hikari_timeout": total("hikaricp_connections_timeout_total"), "dup": out.get("outpost_ingest_duplicates_total", 0),
            "dropped_store": out.get('outpost_ingest_dropped_total{stage="store"}', 0), "dropped_pipeline": out.get('outpost_ingest_dropped_total{stage="pipeline"}', 0),
            "reaped": out.get("outpost_ingest_spool_reaped_files_total", 0)}
    for o in ("accepted", "rejected", "malformed", "oversize", "forbidden"):
        pick[o] = out.get(f'outpost_ingest_envelopes_total{{outcome="{o}"}}', 0)
    for name in ("store", "queue_wait", "process"):
        for part in ("count", "sum", "max"):
            pick[f"{name}_{part}"] = sig(f"{name}_seconds_{part}")
        for q in ("0.5", "0.95", "0.99"):
            pick[f"{name}_p{q}"] = out.get(f'outpost_ingest_{name}_seconds{{signal="error",quantile="{q}"}}', 0)
    return pick


PG_SQL = """SELECT wal_bytes, wal_fpi, wal_sync FROM pg_stat_wal;
SELECT xact_commit, xact_rollback, deadlocks, temp_bytes, blks_read, blks_hit FROM pg_stat_database WHERE datname='outpost';
SELECT sum(fsyncs), sum(writes), sum(extends) FROM pg_stat_io;"""
WAIT_SQL = """SELECT coalesce(wait_event_type||':'||wait_event,'CPU'), count(*) FROM pg_stat_activity
WHERE backend_type='client backend' AND state<>'idle' AND pid<>pg_backend_pid() AND wait_event IS DISTINCT FROM 'ClientRead' GROUP BY 1;"""


class Bench:
    def __init__(self, variant, jar=None, app_env=None, pg_args=()):
        self.variant, self.jar, self.app_env, self.pg_args = variant, jar or f"{WORK}/jars/{variant}.jar", app_env or {}, pg_args
        os.makedirs(EVIDENCE, exist_ok=True)

    def up(self, fresh=True):
        if fresh:
            self.down()
            sh("docker", "network", "create", NET)
            sh("docker", "volume", "create", PG); sh("docker", "volume", "create", SPOOL)
            sh("docker", "run", "--rm", "-v", f"{SPOOL}:/spool", POSTGRES, "chown", "65532:65532", "/spool")
            sh("docker", "run", "-d", "--name", PG, "--network", NET, "--cpuset-cpus", PG_CPUS, "-e", "POSTGRES_DB=outpost", "-e", "POSTGRES_USER=outpost",
               "-e", "POSTGRES_PASSWORD=outpost", "-v", f"{PG}:/var/lib/postgresql/data", POSTGRES, "postgres", "-c", "random_page_cost=1.1", *self.pg_args)
            sh("docker", "run", "-d", "--name", PROBE, "--network", NET, "--cpuset-cpus", LOAD_CPUS, "-v", f"{SPOOL}:/spool:ro", POSTGRES, "sleep", "infinity")
            for _ in range(60):
                if subprocess.run(["docker", "exec", PROBE, "pg_isready", "-h", PG, "-U", "outpost"], capture_output=True).returncode == 0:
                    break
                time.sleep(0.5)
            time.sleep(1)
        self.start_app()
        self.connect()
        rows = self.sql.ask("SELECT count(*) FROM project")
        if rows == ["0"]:
            for i in range(8):
                self.sql.ask(f"INSERT INTO project(slug,name) VALUES('bench-{i}','Bench {i}');"
                             f"INSERT INTO project_key(project_id,public_key) SELECT id,'{i + 1:032x}' FROM project WHERE slug='bench-{i}';")
        self.projects = [r.replace("\t", ":") for r in self.sql.ask("SELECT p.id, k.public_key FROM project p JOIN project_key k ON k.project_id=p.id WHERE slug LIKE 'bench-%' ORDER BY p.id, k.id")]
        return self

    def connect(self):
        self.sql, self.waits, self.spool = psql(), psql(), Shell("sh", end="echo @@")

    def start_app(self):
        sh("docker", "rm", "-f", "-v", APP, check=False)
        self.logs = os.path.join(WORK, "applogs", f"{self.variant}-{int(time.time())}")
        os.makedirs(self.logs, exist_ok=True)
        os.chmod(self.logs, 0o777)
        env = {"OUTPOST_DB_URL": f"jdbc:postgresql://{PG}:5432/outpost", "OUTPOST_ADMIN_EMAIL": "admin@local", "OUTPOST_ADMIN_PASSWORD": "change-me",
               "OUTPOST_INGEST_SPOOL_DIRECTORY": "/spool/ingest", "JAVA_TOOL_OPTIONS": f"-Xmx{HEAP} -Xlog:gc*:file=/logs/gc.log:utctime,uptime,tags:filecount=0", **self.app_env}
        args = ["docker", "run", "-d", "--name", APP, "--network", NET, "--cpuset-cpus", APP_CPUS, "--memory", "3g", "--stop-timeout", "60",
                "-p", "127.0.0.1::8080", "-p", "127.0.0.1::9090", "-v", f"{self.jar}:/app/app.jar:ro", "-v", f"{SPOOL}:/spool", "-v", f"{self.logs}:/logs"]
        for k, v in env.items():
            args += ["-e", f"{k}={v}"]
        sh(*args, RUNTIME)
        for port in (8080, 9090):
            HOST_PORTS[port] = int(sh("docker", "port", APP, f"{port}/tcp").split()[0].rsplit(":", 1)[1])
        self.ready()

    def ready(self, timeout=90):
        deadline = time.time() + timeout
        while time.time() < deadline:
            try:
                if urllib.request.urlopen(host_url(8080, "/readyz"), timeout=2).status == 200:
                    return
            except Exception:
                time.sleep(0.25)
        raise RuntimeError("app not ready: " + sh("docker", "logs", "--tail", "30", APP))

    def down(self):
        for c in (LOAD, APP, PROBE, PG):
            sh("docker", "rm", "-f", "-v", c, check=False)
        for v in (PG, SPOOL):
            sh("docker", "volume", "rm", "-f", v, check=False)
        sh("docker", "network", "rm", NET, check=False)

    def reset(self):
        """Event partitions are recreated, not truncated: a truncated one that autovacuum then analyzes is remembered as empty (see rollover.py)."""
        for row in self.sql.ask("SELECT c.relname, pg_get_expr(c.relpartbound, c.oid) FROM pg_inherits i JOIN pg_class c ON c.oid=i.inhrelid WHERE i.inhparent='event'::regclass"):
            name, bound = row.split("\t")
            self.sql.ask(f"BEGIN; DROP TABLE {name}; CREATE TABLE {name} PARTITION OF event {bound}; COMMIT")
        self.sql.ask("TRUNCATE log_record, txn, span; TRUNCATE issue CASCADE; TRUNCATE release_first_seen, environment, release, log_attribute_key CASCADE; CHECKPOINT;")

    def spool_files(self):
        return int(self.spool.ask("find /spool/ingest -name '*.spool' 2>/dev/null | wc -l")[0])

    def snapshot(self):
        pg = self.sql.ask(PG_SQL)
        wal, db, io = (list(map(float, r.split("\t"))) for r in pg)
        return {"t": time.time(), "app": scrape(), "app_c": container_stats(APP), "pg_c": container_stats(PG),
                "wal_bytes": wal[0], "wal_fpi": wal[1], "wal_sync": wal[2], "commits": db[0], "rollbacks": db[1], "deadlocks": db[2], "temp_bytes": db[3],
                "fsyncs": io[0], "writes": io[1], "extends": io[2]}

    def idle(self, timeout=300):
        deadline = time.time() + timeout
        while time.time() < deadline:
            if self.spool_files() == 0:
                return time.time()
            time.sleep(0.04)
        raise RuntimeError("did not drain")

    def load(self, opts, on_window=None):
        opts = {"projects": ",".join(self.projects[:1]), "target": f"http://{APP}:8080", **opts}
        cmd = ["docker", "run", "--rm", "--name", LOAD, "--network", NET, "--cpuset-cpus", LOAD_CPUS, "-v", f"{WORK}/load:/load:ro", "--entrypoint", "java", RUNTIME,
               "-Xmx3g", "-cp", "/load"] + [f"-D{k}={v}" for k, v in opts.items()] + ["LoadGenerator"]
        p = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
        result, windows = None, []
        for line in p.stdout:
            if line.startswith("{"):
                row = json.loads(line)
                if "result" in row:
                    result = row; result["ended"] = time.time()
                else:
                    windows.append(row)
                    if on_window:
                        on_window(row)
        if result is None:
            raise RuntimeError("load generator failed: " + p.stderr.read()[-2000:])
        p.wait()
        result["windows"] = windows
        return result

    def run(self, name, opts, reset=True, timeout=300, projects=1, sample_every=1.0, guard=None, expect_failures=False):
        if reset:
            self.reset()
        stop, samples, waits = threading.Event(), [], {}

        def sample():
            while not stop.is_set():
                began = time.time()
                try:
                    s = self.snapshot()
                    files = self.spool.ask("find /spool/ingest -name '*.spool' 2>/dev/null | wc -l; du -sk /spool | cut -f1")
                    s["spool_files"], s["spool_kb"] = int(files[0]), int(files[1])
                    samples.append(s)
                    if guard:
                        guard(s)
                except Exception as e:
                    samples.append({"t": time.time(), "error": str(e)[:200]})
                stop.wait(max(0.05, sample_every - (time.time() - began)))

        def watch():
            n = 0
            while not stop.is_set():
                try:
                    for row in self.waits.ask(WAIT_SQL):
                        k, v = row.split("\t"); waits[k] = waits.get(k, 0) + int(v)
                except Exception:
                    return
                stop.wait(0.1)

        before = self.snapshot()
        threads = [threading.Thread(target=sample), threading.Thread(target=watch)]
        [t.start() for t in threads]
        try:
            load = self.load({"projects": ",".join(self.projects[:projects]), **opts})
            drained = self.idle(timeout)
            after = self.snapshot()
        finally:
            stop.set(); [t.join() for t in threads]
        started = load["ended"] - load["seconds"]
        wall = drained - started
        rows = {t: int(self.sql.ask(f"SELECT count(*) FROM {t}")[0]) for t in TABLES}
        issues = list(map(int, self.sql.ask("SELECT count(*), coalesce(sum(event_count),0), (SELECT coalesce(sum(event_count),0) FROM issue_env_stats), (SELECT coalesce(sum(event_count),0) FROM issue_release_env_stats) FROM issue")[0].split("\t")))
        d = lambda k: after["app"][k] - before["app"][k]
        pd = lambda k: after[k] - before[k]
        ok = load["statuses"].get("200", 0)
        good = [s for s in samples if "app" in s]
        pauses = self.pauses(started, drained)
        stats = {
            "variant": self.variant, "scenario": name, "opts": opts, "projects": projects, "accepted": ok, "statuses": load["statuses"], "acknowledged": load["acknowledged"],
            "accept_per_s": ok / load["seconds"], "stored": rows, "issues": issues, "wall_s": wall, "drain_s": drained - load["ended"],
            "stored_per_s": sum(rows.values()) / wall, "events_per_s": rows["event"] / wall,
            "p50_ms": load["p50_ms"], "p95_ms": load["p95_ms"], "p99_ms": load["p99_ms"], "max_ms": load["max_ms"],
            "peak_depth": max([s["app"]["depth"] for s in good] or [0]), "end_depth": next((s["app"]["depth"] for s in reversed(good) if s["t"] <= load["ended"]), 0),
            "queue_wait_mean_ms": 1000 * d("queue_wait_sum") / max(1, d("queue_wait_count")),
            "store_calls": d("store_count"), "store_mean_ms": 1000 * d("store_sum") / max(1, d("store_count")), "store_max_ms": 1000 * after["app"]["store_max"],
            "rows_per_store": rows["event"] / max(1, d("store_count")), "process_mean_us": 1e6 * d("process_sum") / max(1, d("process_count")),
            "app_cpus": (after["app_c"]["cpu_s"] - before["app_c"]["cpu_s"]) / (after["t"] - before["t"]), "pg_cpus": (after["pg_c"]["cpu_s"] - before["pg_c"]["cpu_s"]) / (after["t"] - before["t"]),
            "app_cpu_us_per_row": 1e6 * (after["app_c"]["cpu_s"] - before["app_c"]["cpu_s"]) / max(1, sum(rows.values())),
            "pg_cpu_us_per_row": 1e6 * (after["pg_c"]["cpu_s"] - before["pg_c"]["cpu_s"]) / max(1, sum(rows.values())),
            "alloc_mb_s": d("alloc") / 1e6 / (after["t"] - before["t"]), "alloc_kb_per_env": d("alloc") / 1024 / max(1, ok), "heap_peak_mb": max([s["app"]["heap"] for s in good] or [0]) / 1e6,
            "gc_count": len(pauses), "gc_total_ms": sum(pauses), "gc_max_ms": max(pauses or [0]),
            "wal_mb": pd("wal_bytes") / 1e6, "wal_kb_per_row": pd("wal_bytes") / 1024 / max(1, sum(rows.values())), "commits": pd("commits"), "wal_syncs": pd("wal_sync"), "deadlocks": pd("deadlocks"),
            "pg_write_mb": (after["pg_c"].get("write", 0) - before["pg_c"].get("write", 0)) / 1e6, "app_write_mb": (after["app_c"].get("write", 0) - before["app_c"].get("write", 0)) / 1e6,
            "spool_peak_files": max([s["spool_files"] for s in good] or [0]), "spool_peak_mb": max([s["spool_kb"] for s in good] or [0]) / 1024,
            "dropped_store": d("dropped_store"), "dropped_pipeline": d("dropped_pipeline"), "duplicates": d("dup"), "rejected": d("rejected"),
            "hikari_pending_peak": max([s["app"]["hikari_pending"] for s in good] or [0]), "waits": waits,
            "load_cpu_share": load["cpu_seconds"] / (load["seconds"] * load["cpus"]), "load_shed": load["shed"], "worst_dispatch_lag_ms": load["worst_dispatch_lag_ms"],
            "body_bytes_avg": load["body_bytes"] / max(1, load["n"])}
        bad = []
        if load["shed"]: bad.append("load generator shed")
        if stats["load_cpu_share"] > 0.85: bad.append("load generator CPU")
        unexpected = {k: v for k, v in load["statuses"].items() if k not in ("200", "429")}
        if unexpected and not expect_failures: bad.append(f"unexpected statuses {unexpected}")
        if rows["event"] != issues[1] or issues[1] != issues[2]: bad.append(f"aggregate mismatch {rows['event']} {issues}")
        if stats["dropped_store"] + stats["dropped_pipeline"] and not expect_failures: bad.append("dropped rows")
        if not expect_failures and not opts.get("duplicates") and opts.get("mixed") != "true" and rows["event"] != ok * int(opts.get("events", 1)): bad.append(f"stored {rows['event']} of {ok}")
        if opts.get("mixed") == "true" and not expect_failures and not opts.get("duplicates"):
            sent = lambda kind: load["acknowledged"].get(kind, 0)
            expected = {"event": sent("error"), "log_record": 20 * sent("log"), "txn": sent("transaction") + sent("span"), "span": 5 * sent("transaction") + 10 * sent("span")}
            if rows != expected: bad.append(f"stored {rows}, expected {expected}")
        stats["invalid"] = bad
        stem = os.path.join(EVIDENCE, "runs", f"{time.strftime('%H%M%S')}-{name}-{self.variant}")
        os.makedirs(os.path.dirname(stem), exist_ok=True)
        with gzip.open(stem + ".json.gz", "wt") as f:
            json.dump({"stats": stats, "windows": load["windows"], "samples": samples}, f)
        with open(os.path.join(EVIDENCE, "results.jsonl"), "a") as f:
            f.write(json.dumps(stats) + "\n")
        print(f"{time.strftime('%H:%M:%S')} {self.variant} {name:<28} accept {stats['accept_per_s']:7.0f}/s  stored {stats['stored_per_s']:7.0f}/s  p50/95/99 {stats['p50_ms']:.1f}/{stats['p95_ms']:.1f}/{stats['p99_ms']:.1f} ms"
              f"  depth peak {stats['peak_depth']:.0f} end {stats['end_depth']:.0f}  store {stats['store_mean_ms']:.0f} ms  cpu app {stats['app_cpus']:.2f} pg {stats['pg_cpus']:.2f} load {stats['load_cpu_share']:.2f}"
              f"  gc {stats['gc_count']}x max {stats['gc_max_ms']:.0f} ms  issues {issues[0]} {'INVALID ' + str(bad) if bad else ''}", flush=True)
        return stats

    def pauses(self, start, end):
        out = []
        try:
            for line in open(os.path.join(self.logs, "gc.log")):
                m = re.match(r"\[(\S+?)\+0000\]\[([\d.]+)s\]\[gc\s*\] GC\(\d+\) Pause .* ([\d.]+)ms$", line.rstrip())
                if m:
                    base, frac = m.group(1).split(".")
                    t = __import__("calendar").timegm(time.strptime(base, "%Y-%m-%dT%H:%M:%S")) + float("0." + frac)
                    if start <= t <= end:
                        out.append(float(m.group(3)))
        except FileNotFoundError:
            pass
        return out

    def warm(self, opts=None, count=40_000):
        for framing in ("length", "newline"):
            self.load({"mode": "closed", "count": count, "framing": framing, **(opts or {})})
            self.idle()


def median_table(rows, keys):
    groups = {}
    for r in rows:
        if not r["invalid"]:
            groups.setdefault((r["scenario"], r["variant"]), []).append(r)
    for (scenario, variant), rs in groups.items():
        print(scenario, variant, len(rs), *(f"{k}={statistics.median(r[k] for r in rs):.1f}[{min(r[k] for r in rs):.1f}-{max(r[k] for r in rs):.1f}]" for k in keys))

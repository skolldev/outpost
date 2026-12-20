"""Phase 5: failure and recovery against disposable containers. Runs each scenario on the baseline and the optimized jar."""
from harness import *
import urllib.error
out = []


def report(variant, name, **facts):
    row = {"variant": variant, "scenario": name, **facts}
    out.append(row)
    print(json.dumps(row), flush=True)
    with open(os.path.join(EVIDENCE, "failures.jsonl"), "a") as f:
        f.write(json.dumps(row) + "\n")


def under_load(b, opts, actions):
    """Runs the load and calls each (seconds, action) while it lasts."""
    box = {}
    t = threading.Thread(target=lambda: box.update(load=b.load({"mode": "open", **opts})))
    t.start()
    time.sleep(3)
    start = time.time()
    for at, action in actions:
        time.sleep(max(0, start + at - time.time()))
        action()
    t.join()
    return box["load"]


def facts(b, load, before):
    b.idle(900)
    a = scrape()
    r = list(map(int, b.sql.ask("SELECT (SELECT count(*) FROM event), coalesce(sum(event_count),0), (SELECT coalesce(sum(event_count),0) FROM issue_env_stats), (SELECT coalesce(sum(event_count),0) FROM issue_release_env_stats) FROM issue")[0].split("\t")))
    return {"statuses": load["statuses"], "acknowledged": load["acknowledged"], "stored": r[0], "aggregates_agree": len(set(r)) == 1, "aggregates": r,
            "dropped_store": a["dropped_store"] - before["dropped_store"], "dropped_pipeline": a["dropped_pipeline"] - before["dropped_pipeline"],
            "p99_ms": load["p99_ms"], "max_ms": load["max_ms"], "spool_left": b.spool_files(),
            "unaccounted": load["acknowledged"].get("error", 0) + load["acknowledged"].get("poison", 0) - r[0] - int(a["dropped_store"] - before["dropped_store"])}


def ready():
    try:
        return urllib.request.urlopen("http://127.0.0.1:18080/readyz", timeout=5).status
    except urllib.error.HTTPError as e:
        return e.code
    except Exception as e:
        return type(e).__name__


def errors_logged():
    log = subprocess.run(["docker", "logs", "or-app"], capture_output=True, text=True).stdout
    return [re.sub(r"^\S+\s+", "", l)[:220] for l in log.splitlines() if " WARN " in l or " ERROR " in l]


def database_paused(b):
    b.reset(); before = scrape(); seen = []
    load = under_load(b, {"rate": 500, "seconds": 40}, [(2, lambda: sh("docker", "pause", "or-pg")), (12, lambda: seen.append((ready(), scrape()["depth"]))), (22, lambda: sh("docker", "unpause", "or-pg"))])
    report(b.variant, "database paused 20 s", during=seen, **facts(b, load, before))


def database_restarted(b):
    b.reset(); before = scrape(); seen = []
    load = under_load(b, {"rate": 500, "seconds": 45}, [(2, lambda: sh("docker", "kill", "or-pg")), (8, lambda: seen.append((ready(), scrape()["depth"]))), (17, lambda: sh("docker", "start", "or-pg"))])
    time.sleep(5); b.connect()
    began = time.time(); f = facts(b, load, before)
    report(b.variant, "database killed for 15 s", during=seen, drain_after_load_s=time.time() - began, log=errors_logged()[-4:], **f)


def long_outage(b):
    b.reset(); before = scrape(); seen = []
    load = under_load(b, {"rate": 300, "seconds": 110}, [(2, lambda: sh("docker", "kill", "or-pg")), (60, lambda: seen.append((ready(), scrape()["depth"]))), (77, lambda: sh("docker", "start", "or-pg"))])
    time.sleep(5); b.connect()
    report(b.variant, "database killed for 75 s", during=seen, **facts(b, load, before))


def slow_database(b):
    b.reset(); before = scrape(); depth = []
    load = under_load(b, {"rate": 1500, "seconds": 35}, [(1, lambda: sh("docker", "update", "--cpus", "0.15", "or-pg")), (24, lambda: depth.append(scrape()["depth"])), (25, lambda: sh("docker", "update", "--cpus", "3", "or-pg"))])
    report(b.variant, "database throttled to 0.15 CPU for 24 s", depth_at_end_of_throttle=depth, **facts(b, load, before))


def saturated(variant):
    b = Bench(variant, app_env={"OUTPOST_INGEST_QUEUE_CAPACITY": "5000"}).up(); b.warm(count=4000); b.reset(); before = scrape()
    hold = psql()
    headers = []

    def probe():
        body = b"{}\n{\"type\":\"event\"}\n{\"message\":\"x\"}"
        pid, key = b.projects[0].split(":")
        for _ in range(200):
            try:
                urllib.request.urlopen(urllib.request.Request(f"http://127.0.0.1:18080/api/{pid}/envelope/?sentry_key={key}", body, {"Content-Type": "application/x-sentry-envelope"}), timeout=5).read()
            except urllib.error.HTTPError as e:
                headers.append((e.code, e.headers.get("Retry-After"), e.headers.get("X-Sentry-Rate-Limits"))); return
    load = under_load(b, {"rate": 1500, "seconds": 20}, [(0, lambda: hold.ask("BEGIN; LOCK TABLE issue IN ACCESS EXCLUSIVE MODE;")), (12, probe), (12.5, lambda: headers.append(("readyz", ready()))), (13, lambda: hold.ask("COMMIT;"))])
    report(variant, "queue saturated behind a table lock", probe=headers, **facts(b, load, before))
    hold.close()


def malformed(b):
    b.reset(); before = scrape()
    pid, key = b.projects[0].split(":")
    url = f"http://127.0.0.1:18080/api/{pid}/envelope/?sentry_key={key}"

    def post(body, gz=False):
        r = urllib.request.Request(url, body, {"Content-Type": "application/x-sentry-envelope", **({"Content-Encoding": "gzip"} if gz else {})})
        try:
            with urllib.request.urlopen(r, timeout=20) as a:
                return a.status
        except urllib.error.HTTPError as e:
            return f"{e.code} {e.read().decode()[:120]}"
        except Exception as e:
            return type(e).__name__
    cases = {"truncated length": post(b'{}\n{"type":"event","length":99}\n{}'), "not json": post(b"nope"), "item over 1 MiB": post(b'{}\n{"type":"event"}\n' + b"x" * (1 << 20) + b"y"),
             "item declared over 1 MiB": post(b'{}\n{"type":"event","length":1048577}\n' + b"x" * 1048577), "wire over 4 MiB": post(b"x" * (4 * 1024 * 1024 + 1)),
             "gzip bomb": post(gzip.compress(b'{}\n{"type":"attachment","length":30000000}\n' + b"0" * 30_000_000), True), "truncated gzip": post(gzip.compress(os.urandom(5000))[:3000], True), "empty": post(b""),
             "2 MiB attachment beside an event": post(b'{}\n{"type":"attachment","length":2097152}\n' + b"a" * 2097152 + b'\n{"type":"event"}\n{"event_id":"' + os.urandom(16).hex().encode() + b'"}')}
    load = under_load(b, {"rate": 1000, "seconds": 10, "malformed": 0.1, "poison": 0.002}, [])
    b.idle()
    report(b.variant, "malformed, oversized and poison input", cases=cases, extra_valid_event=1, **facts(b, load, before))


def graceful_stop(b):
    b.reset()
    load = b.load({"mode": "closed", "count": 40000})
    queued = scrape()["depth"]
    began = time.time(); sh("docker", "stop", "or-app"); took = time.time() - began
    stored = int(b.sql.ask("SELECT count(*) FROM event")[0])
    log = [l for l in subprocess.run(["docker", "logs", "or-app"], capture_output=True, text=True).stdout.splitlines() if "ingest" in l.lower()][-2:]
    report(b.variant, "graceful stop with a backlog", acknowledged=load["statuses"], queued_at_stop=queued, stop_took_s=took, stored=stored, lost=load["statuses"].get("200", 0) - stored, spool_left=b.spool_files(), log=[l[:200] for l in log],
           exit=sh("docker", "inspect", "-f", "{{.State.ExitCode}}", "or-app").strip())


def killed(variant):
    env = {"OUTPOST_INGEST_SPOOL_MAX_AGE": "30s", "OUTPOST_INGEST_SPOOL_SWEEP_INTERVAL": "5s"}
    b = Bench(variant, app_env=env).up(); b.warm(count=10000); b.reset()
    load = b.load({"mode": "closed", "count": 40000})
    sh("docker", "kill", "or-app")
    files, stored = b.spool_files(), int(b.sql.ask("SELECT count(*) FROM event")[0])
    r = b.sql.ask("SELECT (SELECT count(*) FROM event)=coalesce(sum(event_count),0) FROM issue")[0]
    b.start_app(); after = b.load({"mode": "closed", "count": 2000}); time.sleep(50)
    report(variant, "killed with a backlog, then restarted", acknowledged=load["statuses"], stored_at_kill=stored, orphaned_spool_files=files, aggregates_agree=r == "t", accepted_after_restart=after["statuses"],
           stored_after_restart=int(b.sql.ask("SELECT count(*) FROM event")[0]), spool_left_after_reaper=b.spool_files(), reaped=scrape()["reaped"])


def triage(b):
    b.reset(); before = scrape(); d0 = b.sql.ask("SELECT deadlocks FROM pg_stat_database WHERE datname='outpost'")[0]
    stop, changes, other = threading.Event(), [0, 0.0], psql()

    def change():
        while not stop.is_set():
            t = time.time()
            for s in ("resolved", "muted", "unresolved"):
                other.ask(f"WITH before AS (SELECT id, status FROM issue WHERE id=(SELECT id FROM issue ORDER BY random() LIMIT 1) FOR NO KEY UPDATE) UPDATE issue SET status='{s}', drops_new_events=false FROM before WHERE issue.id=before.id")
                changes[0] += 1
            changes[1] = max(changes[1], (time.time() - t) / 3)
    t = threading.Thread(target=change); t.start()
    load = under_load(b, {"rate": 2000, "seconds": 20}, [])
    f = facts(b, load, before); stop.set(); t.join()
    report(b.variant, "status changes during ingest", status_changes=changes[0], slowest_round_avg_ms=1000 * changes[1], deadlocks=int(b.sql.ask("SELECT deadlocks FROM pg_stat_database WHERE datname='outpost'")[0]) - int(d0), **f)


if __name__ == "__main__":
    only = os.environ.get("ONLY", "").split(",") if os.environ.get("ONLY") else None
    for v in sys.argv[1:] or ["A", "E"]:
        b = Bench(v).up(); b.warm(count=15000)
        for scenario in (malformed, triage, slow_database, database_paused, database_restarted, long_outage, graceful_stop):
            if only and scenario.__name__ not in only:
                continue
            try:
                scenario(b)
            except Exception as e:
                print("FAILED", v, scenario.__name__, repr(e), flush=True)
        for scenario in (saturated, killed):
            if only and scenario.__name__ not in only:
                continue
            try:
                scenario(v)
            except Exception as e:
                print("FAILED", v, scenario.__name__, repr(e), flush=True)
    Bench("E").down()

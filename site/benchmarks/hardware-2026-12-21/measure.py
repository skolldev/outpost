#!/usr/bin/env python3
"""Runs the published Outpost image under small-server limits and records memory, CPU and backlog. See README.md."""
import json, os, subprocess, sys, tempfile, threading, time, urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
SERVER = os.path.abspath(os.path.join(HERE, "../../../server"))
IMAGE = os.environ.get("OUTPOST_IMAGE", "ghcr.io/skolldev/outpost:0.6.0")
POSTGRES = "postgres:17-alpine"
NAME = "hwreq"
APP_PORT, METRICS_PORT = 28080, 29090
LOAD_CPUS = "8-13"
MB = 1024 * 1024

# CPUs are shared by both containers. What the two limits leave of the server's memory is for the system.
PROFILES = {
    "1gb": {"cpus": "0", "app_mb": 512, "db_mb": 256},
    "2gb": {"cpus": "0-1", "app_mb": 1024, "db_mb": 512},
    "4gb": {"cpus": "0-1", "app_mb": 2048, "db_mb": 1024},
    # The 2 GB server with half a core for each container, to see it fall behind.
    "2gb-slow": {"cpus": "0-1", "app_mb": 1024, "db_mb": 512, "quota": 0.5},
}
# Envelopes per second and seconds. The mix is in README.md.
STEPS = [("light", 10, 30), ("step", 200, 20), ("step", 800, 20), ("overload", 2000, 30)]


def sh(*args, check=True):
    done = subprocess.run(args, capture_output=True, text=True)
    if check and done.returncode:
        raise RuntimeError(f"{' '.join(args)}: {done.stderr[-1500:]}")
    return done.stdout.strip()


def sql(text):
    return sh("docker", "exec", f"{NAME}-db", "psql", "-U", "outpost", "-d", "outpost", "-qAtXc", text)


def down():
    for part in ("load", "app", "db"):
        sh("docker", "rm", "-f", "-v", f"{NAME}-{part}", check=False)
    sh("docker", "network", "rm", NAME, check=False)


def up(profile):
    down()
    sh("docker", "network", "create", NAME)
    limits = lambda mb: ["--cpuset-cpus", profile["cpus"], "--memory", f"{mb}m", "--memory-swap", f"{mb}m",
                         *(["--cpus", str(profile["quota"])] if "quota" in profile else [])]
    sh("docker", "run", "-d", "--name", f"{NAME}-db", "--network", NAME, *limits(profile["db_mb"]),
       "-e", "POSTGRES_DB=outpost", "-e", "POSTGRES_USER=outpost", "-e", "POSTGRES_PASSWORD=outpost", POSTGRES)
    while subprocess.run(["docker", "exec", f"{NAME}-db", "pg_isready", "-h", "127.0.0.1", "-U", "outpost"], capture_output=True).returncode:
        time.sleep(0.3)
    began = time.time()
    sh("docker", "run", "-d", "--name", f"{NAME}-app", "--network", NAME, *limits(profile["app_mb"]),
       "-p", f"127.0.0.1:{APP_PORT}:8080", "-p", f"127.0.0.1:{METRICS_PORT}:9090",
       "-e", f"OUTPOST_DB_URL=jdbc:postgresql://{NAME}-db:5432/outpost", "-e", "OUTPOST_DB_USER=outpost", "-e", "OUTPOST_DB_PASSWORD=outpost",
       "-e", "OUTPOST_ADMIN_EMAIL=admin@local", "-e", "OUTPOST_ADMIN_PASSWORD=change-me", IMAGE)
    while True:
        try:
            if urllib.request.urlopen(f"http://127.0.0.1:{APP_PORT}/readyz", timeout=2).status == 200:
                break
        except Exception:
            if time.time() - began > 180 or not running():
                raise RuntimeError("Outpost did not start: " + sh("docker", "logs", "--tail", "15", f"{NAME}-app", check=False))
            time.sleep(0.2)
    started = time.time() - began
    sql("INSERT INTO project(slug,name) VALUES('bench','Bench')")
    sql(f"INSERT INTO project_key(project_id,public_key) SELECT id,'{1:032x}' FROM project WHERE slug='bench'")
    return started, sql("SELECT id FROM project WHERE slug='bench'") + f":{1:032x}"


def running():
    return sh("docker", "inspect", "-f", "{{.State.Running}}", f"{NAME}-app", check=False) == "true"


def stats(part):
    """Memory the way `docker stats` shows it, without file cache the kernel can drop, and CPU seconds."""
    raw = json.loads(sh("curl", "-s", "--unix-socket", SOCKET, f"http://docker/containers/{NAME}-{part}/stats?stream=false&one-shot=true"))
    memory = raw["memory_stats"]
    return (memory["usage"] - memory["stats"]["inactive_file"]) / MB, raw["cpu_stats"]["cpu_usage"]["total_usage"] / 1e9


def metrics():
    text = urllib.request.urlopen(f"http://127.0.0.1:{METRICS_PORT}/actuator/prometheus", timeout=20).read().decode()
    found = dict(line.rsplit(" ", 1) for line in text.splitlines() if line and line[0] != "#")
    total = lambda prefix: sum(float(v) for k, v in found.items() if k.startswith(prefix))
    return {"depth": total("outpost_ingest_queue_depth"), "dropped": total("outpost_ingest_dropped_total")}


class Sampler:
    def __enter__(self):
        self.stop, self.app, self.db, self.depth = threading.Event(), [], [], []
        self.began, self.cpu = time.time(), (stats("app")[1], stats("db")[1])
        self.thread = threading.Thread(target=self.watch)
        self.thread.start()
        return self

    def watch(self):
        while not self.stop.wait(0.5):
            try:
                self.app.append(stats("app")[0])
                self.db.append(stats("db")[0])
                self.depth.append(metrics()["depth"])
            except OSError:
                pass

    def __exit__(self, *_):
        self.stop.set()
        self.thread.join()
        seconds = time.time() - self.began
        peak = lambda values: round(max(values or [0]))
        self.result = {"app_mb_peak": peak(self.app), "db_mb_peak": peak(self.db), "queue_peak": peak(self.depth),
                       "app_cpus": round((stats("app")[1] - self.cpu[0]) / seconds, 3), "db_cpus": round((stats("db")[1] - self.cpu[1]) / seconds, 3)}


def load(project, rate, seconds):
    out = sh("docker", "run", "--rm", "--name", f"{NAME}-load", "--network", NAME, "--cpuset-cpus", LOAD_CPUS, "-v", f"{CLASSES}:/load:ro",
             "--entrypoint", "java", IMAGE, "-Xmx2g", "-cp", "/load", f"-Dtarget=http://{NAME}-app:8080", f"-Dprojects={project}", "-Dmode=open",
             f"-Drate={rate}", f"-Dseconds={seconds}", "-Dmixed=true", "-Dsize=medium", "-Dframing=newline", "LoadGenerator")
    return next(json.loads(line) for line in out.splitlines() if '"result"' in line)


def rows():
    return {t: int(sql(f"SELECT count(*) FROM {t}")) for t in ("event", "log_record", "txn", "span")}


def drain(limit=180):
    began = time.time()
    while metrics()["depth"] > 0:
        if time.time() - began > limit:
            raise TimeoutError("the queue did not drain")
        time.sleep(0.3)
    return time.time() - began


def out_of_memory():
    logs = subprocess.run(["docker", "logs", f"{NAME}-app"], capture_output=True, text=True)
    return "OutOfMemoryError" in logs.stdout + logs.stderr


def measure(name, idle_seconds, steps):
    profile = PROFILES[name]
    started, project = up(profile)
    report = {"profile": name, **profile, "start_seconds": round(started, 1), "steps": []}
    time.sleep(idle_seconds)
    with Sampler() as idle:
        time.sleep(10)
    report["idle"] = idle.result
    print(json.dumps(report), flush=True)
    for kind, rate, seconds in steps:
        before = rows()
        with Sampler() as during:
            result = load(project, rate, seconds)
            waiting = drained = None
            try:
                waiting = metrics()["depth"]
                drained = drain()
            except OSError:
                pass
        after = rows()
        step = {"kind": kind, "envelopes_per_second": rate, "seconds": seconds, "statuses": result["statuses"], "p95_ms": result["p95_ms"],
                "average_body_bytes": round(result["body_bytes"] / result["n"]), "queue_at_end": waiting, "drain_seconds": drained and round(drained, 1), "recovered": drained is not None,
                "out_of_memory": out_of_memory(), "not_sent": result["shed"],
                "stored": {t: after[t] - before[t] for t in after}, "process_running": running(), **during.result}
        report["steps"].append(step)
        print(json.dumps(step), flush=True)
        if drained is None:
            return report
    report["dropped"] = metrics()["dropped"]
    report["restarts_or_oom"] = [sh("docker", "inspect", "-f", "{{.State.OOMKilled}} {{.RestartCount}}", f"{NAME}-{part}") for part in ("app", "db")]
    return report


if __name__ == "__main__":
    SOCKET = next(p for p in ("/var/run/docker.sock", os.path.expanduser("~/.docker/run/docker.sock")) if os.path.exists(p))
    trial = sys.argv[1:] == ["trial"]
    with tempfile.TemporaryDirectory(dir=os.path.expanduser("~/.cache") if os.path.isdir(os.path.expanduser("~/.cache")) else None) as CLASSES:
        os.chmod(CLASSES, 0o755)
        sh("javac", "-d", CLASSES, f"{SERVER}/scripts/ingest-readiness/LoadGenerator.java", f"{SERVER}/src/test/java/dev/outpost/support/EnvelopeFactory.java")
        try:
            if trial:
                measure("1gb", 3, [("light", 10, 8), ("step", 200, 8)])
            else:
                names = sys.argv[1:] or list(PROFILES)
                path = os.path.join(HERE, "results.json")
                found = json.load(open(path)) if os.path.exists(path) else {"profiles": {}}
                found["image"] = sh("docker", "image", "inspect", "-f", "{{index .RepoDigests 0}}", IMAGE)
                for name in names:
                    found["profiles"][name] = measure(name, 20, STEPS)
                    with open(path, "w") as f:
                        json.dump(found, f, indent=2)
        finally:
            down()

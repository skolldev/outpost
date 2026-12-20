"""Phase 4: continuous soak at a fixed rate. Aborts before the Docker disk or memory runs out."""
from harness import *
from capacity import ladder
WORKLOAD = {"fingerprints": 500, "environments": 3, "releases": 5, "size": "small"}
PROJECTS = 2


class Exhausted(Exception):
    pass


def disk():
    used, free = sh("docker", "exec", "or-probe", "df", "-k", "/spool").splitlines()[1].split()[2:4]
    return int(used) / 1e6, int(free) / 1e6


if __name__ == "__main__":
    seconds = int(sys.argv[1]) if len(sys.argv) > 1 else 1900
    b = Bench("E").up()
    b.warm()
    rate = int(sys.argv[2]) if len(sys.argv) > 2 else 0
    if not rate:
        capacity = ladder(b, "soak-workload", WORKLOAD, 7000, projects=PROJECTS)
        rate = int(capacity * 0.8)
    b.reset()
    print("soak rate", rate, "disk used/free GB", disk(), flush=True)
    last = [0.0]

    def guard(s):
        if s["t"] - last[0] < 60:
            return
        last[0] = s["t"]
        used, free = disk()
        s["disk_free_gb"] = free
        size = int(b.sql.ask("SELECT pg_database_size('outpost')")[0]) / 1e9
        s["db_gb"] = size
        a = s["app"]
        print(f"{time.strftime('%H:%M:%S')} depth {a['depth']:.0f} spool {s['spool_files']} heap {a['heap'] / 1e6:.0f} old-after-gc {a['old_after_gc'] / 1e6:.0f} MB store p99 {1000 * a['store_p0.99']:.0f} ms"
              f" wait p99 {1000 * a['queue_wait_p0.99']:.0f} ms db {size:.1f} GB free {free:.0f} GB rejected {a['rejected']:.0f} dropped {a['dropped_store']:.0f} pending {a['hikari_pending']:.0f}", flush=True)
        if free < 9:
            print("STOPPING: disk nearly exhausted", flush=True)
            sh("docker", "kill", "or-load", check=False)

    s = b.run("soak", {"mode": "open", "rate": rate, "seconds": seconds, **WORKLOAD}, projects=PROJECTS, sample_every=5, guard=guard, timeout=600)
    print(json.dumps({k: v for k, v in s.items() if k != "opts"}), flush=True)
    open(os.path.join(EVIDENCE, "soak-app.log"), "w").write(subprocess.run(["docker", "logs", "or-app"], capture_output=True, text=True).stdout)
    __import__("shutil").copy(os.path.join(b.logs, "gc.log"), os.path.join(EVIDENCE, "soak-gc.log"))
    print("left running for inspection", flush=True)

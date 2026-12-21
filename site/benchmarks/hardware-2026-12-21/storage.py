#!/usr/bin/env python3
"""Measures how much database space each kind of telemetry takes, indexes included. See README.md."""
import json, os, subprocess, sys, tempfile
import measure

HERE = measure.HERE
SEED = os.path.abspath(os.path.join(HERE, "../../../demo/seed/seed.py"))
SIZES = """SELECT p.relname, sum(pg_total_relation_size(i.inhrelid)) FROM pg_inherits i JOIN pg_class p ON p.oid = i.inhparent
WHERE p.relname IN ('event','log_record','txn','span') GROUP BY 1"""


def sizes():
    """Bytes per stored row. The empty partitions that Outpost creates ahead are part of the total."""
    measure.sql("CHECKPOINT")
    found = {}
    for line in measure.sql(SIZES).splitlines():
        table, size = line.split("|")
        count = int(measure.sql(f"SELECT count(*) FROM {table}"))
        found[table] = {"rows": count, "megabytes": round(int(size) / measure.MB, 1), "bytes_per_row": round(int(size) / max(1, count))}
    return found


def synthetic(classes):
    _, project = measure.up({"cpus": "0-3", "app_mb": 3072, "db_mb": 3072})
    measure.sh("docker", "run", "--rm", "--name", f"{measure.NAME}-load", "--network", measure.NAME, "--cpuset-cpus", measure.LOAD_CPUS,
               "-v", f"{classes}:/load:ro", "--entrypoint", "java", measure.IMAGE, "-Xmx2g", "-cp", "/load", f"-Dtarget=http://{measure.NAME}-app:8080",
               f"-Dprojects={project}", "-Dmode=closed", "-Dclients=32", "-Dcount=100000", "-Dmixed=true", "-Dsize=medium", "-Dframing=newline", "LoadGenerator")
    measure.drain()
    return sizes()


def demo():
    measure.up({"cpus": "0-3", "app_mb": 3072, "db_mb": 3072})
    subprocess.run([sys.executable, SEED, "--url", f"http://127.0.0.1:{measure.APP_PORT}", "--db-container", f"{measure.NAME}-db"], check=True)
    measure.drain()
    return sizes()


if __name__ == "__main__":
    measure.SOCKET = next(p for p in ("/var/run/docker.sock", os.path.expanduser("~/.docker/run/docker.sock")) if os.path.exists(p))
    cache = os.path.expanduser("~/.cache")
    with tempfile.TemporaryDirectory(dir=cache if os.path.isdir(cache) else None) as classes:
        os.chmod(classes, 0o755)
        measure.sh("javac", "-d", classes, f"{measure.SERVER}/scripts/ingest-readiness/LoadGenerator.java",
                   f"{measure.SERVER}/src/test/java/dev/outpost/support/EnvelopeFactory.java")
        try:
            result = {"synthetic": synthetic(classes), "demo": demo()}
            print(json.dumps(result, indent=2))
            with open(os.path.join(HERE, "storage.json"), "w") as f:
                json.dump(result, f, indent=2)
        finally:
            measure.down()

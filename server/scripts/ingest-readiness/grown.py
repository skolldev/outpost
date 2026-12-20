"""Capacity on the database the last soak left behind, where the key indexes no longer fit in shared_buffers. Same data for each variant."""
from harness import *
STEP = int(os.environ.get("STEP", "120"))
WORKLOAD = {"fingerprints": 500, "environments": 3, "releases": 5}
COUNT = "SELECT count(*) FROM event"


def attach(variant):
    b = Bench(variant)
    b.start_app(); b.connect()
    b.projects = [r.replace("\t", ":") for r in b.sql.ask("SELECT p.id, k.public_key FROM project p JOIN project_key k ON k.project_id=p.id WHERE slug LIKE 'bench-%' ORDER BY p.id, k.id")]
    return b


for spec in sys.argv[1:]:
    variant, rates = spec.split(":")
    b = attach(variant)
    b.load({"mode": "open", "rate": 1500, "seconds": 40, **WORKLOAD, "projects": ",".join(b.projects[:2])}); b.idle()
    for rate in map(int, rates.split(",")):
        rows, before, depths = int(b.sql.ask(COUNT)[0]), b.snapshot(), []
        stop = threading.Event()

        def watch():
            while not stop.wait(2):
                depths.append(scrape()["depth"])
        t = threading.Thread(target=watch); t.start()
        load = b.load({"mode": "open", "rate": rate, "seconds": STEP, **WORKLOAD, "projects": ",".join(b.projects[:2])})
        ended = time.time(); stop.set(); t.join(); b.idle(900); drained = time.time(); after = b.snapshot()
        stored = int(b.sql.ask(COUNT)[0]) - rows
        third = max(1, len(depths) // 3)
        row = {"variant": variant, "rate": rate, "events_before": rows, "stored": stored, "statuses": load["statuses"], "stored_per_s": stored / (load["seconds"] + drained - ended), "drain_s": drained - ended,
               "depth_first_third": statistics.mean(depths[:third]), "depth_last_third": statistics.mean(depths[-third:]), "p99_ms": load["p99_ms"], "wal_kb_per_row": (after["wal_bytes"] - before["wal_bytes"]) / 1024 / max(1, stored),
               "fpi_per_row": (after["wal_fpi"] - before["wal_fpi"]) / max(1, stored), "store_mean_ms": 1000 * (after["app"]["store_sum"] - before["app"]["store_sum"]) / max(1, after["app"]["store_count"] - before["app"]["store_count"])}
        row["sustained"] = load["statuses"].get("429", 0) == 0 and row["depth_last_third"] < rate and row["drain_s"] < 3
        print(json.dumps(row), flush=True)
        with open(os.path.join(EVIDENCE, "grown.jsonl"), "a") as f:
            f.write(json.dumps(row) + "\n")

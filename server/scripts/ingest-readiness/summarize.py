"""Medians and ranges per scenario and variant: summarize.py results.jsonl [scenario prefix...]"""
import json, statistics, sys
rows = [json.loads(l) for l in open(sys.argv[1])]
KEYS = [("stored_per_s", 0), ("accept_per_s", 0), ("p50_ms", 2), ("p95_ms", 1), ("p99_ms", 1), ("queue_wait_mean_ms", 1), ("peak_depth", 0), ("store_mean_ms", 1), ("process_mean_us", 0), ("app_cpu_us_per_row", 0),
        ("pg_cpu_us_per_row", 0), ("app_cpus", 2), ("pg_cpus", 2), ("alloc_mb_s", 0), ("alloc_kb_per_env", 0), ("heap_peak_mb", 0), ("gc_count", 0), ("gc_total_ms", 0), ("gc_max_ms", 1), ("wal_kb_per_row", 2), ("wal_syncs", 0),
        ("commits", 0), ("pg_write_mb", 0), ("app_write_mb", 0), ("spool_peak_mb", 0), ("load_cpu_share", 2)]
groups = {}
for r in rows:
    if sys.argv[2:] and not any(r["scenario"].startswith(p) for p in sys.argv[2:]):
        continue
    groups.setdefault(r["scenario"], {}).setdefault(r["variant"], []).append(r)
for scenario, by in groups.items():
    print(f"\n### {scenario}  " + "  ".join(f"{v}: n={len(rs)}" + (f" INVALID {sum(bool(r['invalid']) for r in rs)}" if any(r["invalid"] for r in rs) else "") for v, rs in sorted(by.items())))
    print("| metric | " + " | ".join(sorted(by)) + " |\n|---|" + "--:|" * len(by))
    for key, digits in KEYS:
        cells = []
        for v in sorted(by):
            xs = [r[key] for r in by[v] if not r["invalid"]]
            cells.append(f"{statistics.median(xs):,.{digits}f} ({min(xs):,.{digits}f}–{max(xs):,.{digits}f})" if xs else "—")
        print(f"| {key} | " + " | ".join(cells) + " |")

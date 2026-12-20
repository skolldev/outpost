"""Phase 3: workload diversity, baseline against both optimizations, three alternating rounds."""
from harness import *
SCENARIOS = [
    ("fp-1", {"fingerprints": 1}, 1), ("fp-50", {}, 1), ("fp-500", {"fingerprints": 500}, 1), ("fp-5000", {"fingerprints": 5000}, 1),
    ("fp-unique", {"fingerprints": 0}, 1), ("projects-4", {}, 4), ("gzip-length", {"gzip": "true"}, 1), ("gzip-newline", {"gzip": "true", "framing": "newline"}, 1),
    ("medium-length", {"size": "medium", "count": 12000}, 1), ("medium-newline", {"size": "medium", "count": 12000, "framing": "newline"}, 1),
    ("medium-gzip", {"size": "medium", "count": 12000, "gzip": "true"}, 1),
    ("large-length", {"size": "large", "count": 2500}, 1), ("large-newline", {"size": "large", "count": 2500, "framing": "newline"}, 1),
    ("mixed", {"mixed": "true"}, 1), ("mixed-4-projects", {"mixed": "true"}, 4), ("duplicates-50pct", {"duplicates": 0.5}, 1),
    ("env5-release20", {"environments": 5, "releases": 20}, 1), ("env3-release500-fp500", {"environments": 3, "releases": 500, "fingerprints": 500}, 1),
    ("batched-10-unique", {"events": 10, "fingerprints": 0, "count": 5000}, 1), ("poison-1pct", {"poison": 0.01, "count": 8000}, 1)]
RATES = [("trickle-20", {"mode": "open", "rate": 20, "seconds": 20}, 1), ("trickle-unique-20", {"mode": "open", "rate": 20, "seconds": 20, "fingerprints": 0}, 1),
         ("steady-300", {"mode": "open", "rate": 300, "seconds": 20}, 1)]
if __name__ == "__main__":
    for n in range(int(sys.argv[1]) if len(sys.argv) > 1 else 3):
        for v in ("AE", "EA")[n % 2]:
            b = Bench(v).up()
            b.warm()
            for name, opts, projects in SCENARIOS + RATES:
                try:
                    b.run(name, {"mode": "closed", "count": 30000, **opts}, projects=projects, expect_failures="poison" in opts)
                except Exception as e:
                    print("FAILED", v, name, e, flush=True)
    Bench("E").down()

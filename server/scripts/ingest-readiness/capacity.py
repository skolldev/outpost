"""Sustainable capacity: 30 s open-loop steps, rising until the server falls behind.
A step is sustained when nothing is rejected and the backlog left at its end is under one second of load."""
from harness import *
START = {"A": 3000, "B": 3000, "C": 8000, "D": 9000, "E": 9000}


def ladder(b, name, opts, start, projects=1, seconds=30):
    best, rate = 0, start
    while True:
        s = b.run(f"{name}@{rate}", {"mode": "open", "rate": rate, "seconds": seconds, **opts}, projects=projects)
        sustained = not s["invalid"] and s["rejected"] == 0 and s["end_depth"] < rate and s["drain_s"] < 2
        if s["invalid"] or (not sustained and best):
            break
        if sustained:
            best = rate
            rate += 500 if rate < 6000 else 1000
        else:
            rate = int(rate * 0.75) // 250 * 250
            if rate < 250:
                break
    print(f"CAPACITY {b.variant} {name} {best}", flush=True)
    with open(os.path.join(EVIDENCE, "capacity.jsonl"), "a") as f:
        f.write(json.dumps({"variant": b.variant, "workload": name, "sustained": best}) + "\n")
    return best


if __name__ == "__main__":
    for n in range(int(sys.argv[1]) if len(sys.argv) > 1 else 3):
        for v in ["ABCDE", "EDCBA", "CEADB"][n % 3]:
            b = Bench(v).up()
            b.warm()
            ladder(b, "ladder-length", {}, START[v])
    Bench("E").down()

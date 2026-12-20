"""Phase 2: the four variants plus E (D with the duplicate probe replanned), rotated order, a fresh database and JVM for each variant in each round."""
from harness import *
ROUNDS = int(sys.argv[1]) if len(sys.argv) > 1 else 5
orders = ["ABCDE", "EDCBA", "CEADB", "BDECA", "DAEBC"]
for n in range(ROUNDS):
    for v in orders[n % 5]:
        b = Bench(v).up()
        b.warm()
        for framing in ("length", "newline"):
            b.run(f"burst-{framing}", {"mode": "closed", "count": 45000, "framing": framing})
        for framing in ("length", "newline"):
            b.run(f"steady1000-{framing}", {"mode": "open", "rate": 1000, "seconds": 20, "framing": framing})
Bench("E").down()

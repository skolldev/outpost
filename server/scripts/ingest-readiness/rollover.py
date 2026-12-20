"""The duplicate probe's plan after a weekly rollover: the live partition was analyzed while empty (any VACUUM or ANALYZE by an operator does
that to next week's partition), its siblings were not. Needs large batches: with one-event batches Postgres keeps planning afresh. Autovacuum runs as shipped, so it repairs the plan within its one-minute cycle."""
from harness import *
for v in sys.argv[1:] or ["A", "D", "E"]:
    b = Bench(v).up()
    b.warm()
    part = b.sql.ask("SELECT tableoid::regclass FROM event LIMIT 1")[0]
    for analyzed in (False, True, True, True):
        b.reset()
        if analyzed:
            b.sql.ask(f"ANALYZE {part}")
        b.run("rollover-" + ("analyzed-empty" if analyzed else "control"), {"mode": "closed", "count": 45000}, reset=False, timeout=600)
Bench("E").down()

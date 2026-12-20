"""Diagnosis: the foreign-key check on issue, planned as a sequential scan while issue is tiny, runs once per event under
per-event upserts and only for new rows under batched ones. Autovacuum is held off so that nothing replans it."""
from harness import *
for v in sys.argv[1:] or ["A", "B", "C", "D"]:
    b=Bench(v).up()
    b.sql.ask("ALTER SYSTEM SET autovacuum_naptime='1h'; SELECT pg_reload_conf()")
    b.start_app(); b.connect(); b.warm(); b.reset()
    b.sql.ask("VACUUM ANALYZE issue")
    b.run("fk-scan", {"mode": "closed", "count": 45000}, reset=False)
    for row in b.sql.ask("SELECT relname, n_live_tup,n_dead_tup,seq_scan,seq_tup_read,idx_scan,pg_relation_size(relid)/8192 FROM pg_stat_user_tables WHERE relname LIKE 'issue%'"):
        print(v, row)

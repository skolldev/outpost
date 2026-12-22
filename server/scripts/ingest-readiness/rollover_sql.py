"""The duplicate probe alone, in SQL: last week holds rows, this week was analyzed while empty, then fills up. Prints the scan chosen and its time."""
import subprocess
from harness import PG, PROBE
def q(sql):
    p=subprocess.run(["docker","exec","-i",PROBE,"psql","-qAtX",f"postgresql://outpost:outpost@{PG}/outpost"],input=sql,capture_output=True,text=True); return p.stdout+p.stderr[-300:]
def fill(n,at): return f"INSERT INTO event(id,project_id,issue_id,environment,\"timestamp\",data) SELECT gen_random_uuid(),1,1,'e',timestamptz '{at}'+i*interval '1 ms',jsonb_build_object('p',repeat('x',600)) FROM generate_series(1,{n}) i;"
recreate="""DO $$ DECLARE p text; BEGIN FOR p IN SELECT inhrelid::regclass::text FROM pg_inherits WHERE inhparent='event'::regclass LOOP EXECUTE 'DROP TABLE '||p; END LOOP; END $$;
CREATE TABLE event_p20261214 PARTITION OF event FOR VALUES FROM ('2026-12-14') TO ('2026-12-21'); CREATE TABLE event_p20261221 PARTITION OF event FOR VALUES FROM ('2026-12-21') TO ('2026-12-28'); CREATE TABLE event_p20261228 PARTITION OF event FOR VALUES FROM ('2026-12-28') TO ('2027-01-04');"""
import sys; PRE=sys.argv[1] if len(sys.argv)>1 else ""
probe="""PREPARE probe(text,text) AS SELECT e.id, e."timestamp" FROM event e JOIN unnest(string_to_array($1, ',')::uuid[], string_to_array($2, ',')::timestamptz[]) AS probe (id, ts) ON e.id = probe.id AND e."timestamp" = probe.ts;
SELECT string_agg(gen_random_uuid()::text, ',') AS ids, string_agg((timestamptz '2026-12-22' + i * interval '1 ms')::text, ',') AS tss FROM generate_series(1,500) i \\gset
"""
run="EXECUTE probe(:'ids', :'tss');\n"
for last_week in (20000,200000):
  for maintenance in ("", "VACUUM ANALYZE;", "ANALYZE;", "VACUUM;"):
    for mode in ("auto","force_generic_plan"):
      o=q(PRE+"SET client_min_messages=error;"+recreate+fill(last_week,'2026-12-15')+"ANALYZE event_p20261214;"+maintenance+f"SET plan_cache_mode={mode};"+probe+run*8+fill(45000,'2026-12-21 12:00')+"EXPLAIN (ANALYZE, TIMING OFF) "+run)
      ls=[l.strip() for l in o.splitlines()]
      print(last_week,maintenance or "autovacuum only",mode,[l.split('(')[0] for l in ls if 'event_p20261221' in l and 'Scan' in l],ls[0].split('(')[0],[l for l in ls if 'Execution' in l])

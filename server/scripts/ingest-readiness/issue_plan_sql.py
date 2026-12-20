"""Writes SQL that compares custom and generic plans of the batched issue statement, from 1 to 5,000 fingerprints."""
import re,subprocess
src=open(__import__('os').path.dirname(__import__('os').path.abspath(__file__))+'/../../../server/src/main/java/dev/outpost/pipeline/EventStore.java').read()
sql=re.search(r'ISSUE_UPSERT = """\n(.*?)"""',src,re.S).group(1)
n=[0]
def r(m): n[0]+=1; return '$%d'%n[0]
sql=re.sub(r'\?',r,sql)
out=["\\set ON_ERROR_STOP 1","INSERT INTO project(slug,name) VALUES('plan','plan') ON CONFLICT DO NOTHING;",
"PREPARE u(text[],text[],text[],text[],text[],text[],text[],bigint,timestamptz) AS "+sql+";"]
for mode in ('force_custom_plan','force_generic_plan'):
  for rows,fps in ((1,1),(500,50),(500,500),(5000,50),(5000,5000)):
    out.append(f"SET plan_cache_mode={mode};")
    # seed twice so that second is the update path
    arr=lambda e: f"(select array_agg(({e})::text order by i) from generate_series(1,{rows}) i)"
    args=",".join([arr(f"md5((i%{fps})::text)||'{rows}{fps}'"),arr("'title '||i"),arr("'culprit'"),arr("'error'"),arr("(now()-i*interval '1 ms')::text"),arr("'prod'"),arr("'r1'"),"(select id from project where slug='plan')","now()"])
    vals=f"SELECT format('EXPLAIN (ANALYZE,COSTS,TIMING OFF) EXECUTE u(%L,%L,%L,%L,%L,%L,%L,%L,%L)',{args})"
    for phase in ('insert','update'):
      out.append(f"\\echo ==== {mode} rows={rows} fps={fps} {phase}")
      out.append("BEGIN;" if phase=='insert' else "BEGIN;")
      out.append(vals+" \\gexec"); out.append("COMMIT;")
  out.append("DELETE FROM issue;")
print("\n".join(out))

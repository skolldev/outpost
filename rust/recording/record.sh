#!/usr/bin/env bash
# Records the Java server into rust/app-cases, in three shards side by side. Needs setup.sh to have run.
. "$(dirname "$0")/lib.sh"

AFTER_JANUARY='(2026-(0[2-9]|1[0-2])|20(2[7-9]|[3-8][0-9])-[01][0-9])-[0-3][0-9]([T ][0-2][0-9]:[0-5][0-9](:[0-5][0-9](\.[0-9]+)?)?(Z|\+00)?)?'
# A Tool's cursor is deflated text that holds the time of the first read.
CURSOR='eJ[A-Za-z0-9_-]{40,}'
# Java lists several allowed methods in an order that changes with every start.
METHODS='(GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS)(, ?(GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS))+'
HTTP_DATE='[A-Z][a-z][a-z], [0-3][0-9] [A-Z][a-z][a-z] 20[0-9][0-9] [0-9:]+ GMT'
SESSION_END='\.[0-9]{10}\.[A-Za-z0-9_-]{43}'
SHARDS=$WORK/record
rm -rf "$SHARDS"

record() {
	local dir=$SHARDS/$1
	mkdir -p "$dir/rust" && ln -s "$ROOT/rust/recording" "$dir/rust/recording"
	python3 -B "$ROOT/rust/recording/cases.py" "$1" >"$dir/inputs.jsonl"
	cd "$dir" && RECORDING_SHARD=$1 rust-anything app record . --http --no-traps --inputs inputs.jsonl --pace 60 \
		--db-reset "python3 -B rust/recording/db.py reset" --db-dump "python3 -B rust/recording/db.py dump" \
		--ready "GET /healthz" --ready-timeout 90 --normalize key-order --normalize "after_january=$AFTER_JANUARY" \
		--normalize "cursor=$CURSOR" --normalize "methods=$METHODS" --normalize "http_date=$HTTP_DATE" --normalize "session_end=$SESSION_END" \
		-- java -jar "$JAR" "--server.port={port}"
}

pids=()
for shard in 0 1 2; do
	(OUTPOST_MANAGEMENT_PORT=$((18201 + shard)) OUTPOST_DB_URL=jdbc:postgresql://localhost:$DB_PORT/outpost_$shard \
		OUTPOST_INGEST_SPOOL_DIRECTORY=$WORK/spool-$shard record $shard >"$WORK/record-$shard.log" 2>&1) &
	pids+=($!)
done
failed=0
for shard in 0 1 2; do
	wait "${pids[$shard]}" || { failed=1; echo "shard $shard failed:"; tail -5 "$WORK/record-$shard.log"; }
done
[ $failed = 0 ] || exit 1

CASES=$ROOT/rust/app-cases
rm -rf "$CASES" && mkdir -p "$CASES/http"
for shard in 0 1 2; do cp "$SHARDS/$shard/rust/app-cases/http/"* "$CASES/http/"; done
python3 - "$SHARDS" "$CASES" <<'PY'
import json, pathlib, sys
shards = [json.loads((pathlib.Path(sys.argv[1]) / str(n) / "rust/app-cases/rust-anything.json").read_text()) for n in range(3)]
merged = dict(shards[0])
for key in {k for s in shards for k in s}:
    values = [s.get(key) for s in shards]
    if all(v == values[0] for v in values):
        merged[key] = values[0]
    elif all(isinstance(v, (list, type(None))) for v in values):
        merged[key] = sorted({json.dumps(x, sort_keys=True) for v in values for x in v or []})
        merged[key] = [json.loads(x) for x in merged[key]]
    elif all(isinstance(v, (dict, type(None))) for v in values):
        merged[key] = {k: x for v in values for k, x in (v or {}).items()}
    else:
        sys.exit(f"the shards disagree on {key}: {values}")
(pathlib.Path(sys.argv[2]) / "rust-anything.json").write_text(json.dumps(merged, indent=2) + "\n")
PY
echo "$(find "$CASES/http" -name '*.toml' | wc -l | tr -d ' ') cases"

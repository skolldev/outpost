#!/usr/bin/env bash
# Refreshes cursors.json. Run it after changing seed.sql.
. "$(dirname "$0")/lib.sh"
python3 -B "$ROOT/rust/recording/db.py" reset
PORT=${RECORDING_SETUP_PORT:-18200}
java -jar "$JAR" --server.port="$PORT" >"$WORK/cursors.log" 2>&1 &
SERVER=$!
trap 'kill $SERVER 2>/dev/null || true' EXIT
until curl -sf -o /dev/null "http://localhost:$PORT/healthz"; do kill -0 $SERVER; sleep 0.3; done
python3 -B "$ROOT/rust/recording/cursors.py" "http://localhost:$PORT"

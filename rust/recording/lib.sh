# shellcheck shell=bash disable=SC2034
# Shared by the other scripts. Everything here belongs to the recording: its own container, port and temporary folder.
set -euo pipefail
ROOT=$(cd -P "$(dirname "$0")/../.." && pwd -P)
WORK=${RECORDING_WORK:-/tmp/outpost-recording}
DB_CONTAINER=outpost-recording-db
DB_PORT=${RECORDING_DB_PORT:-5450}
JAR=$WORK/outpost.jar
mkdir -p "$WORK"

# Shards run side by side, each with its own database, management port and spool.
SHARD=${RECORDING_SHARD:-0}
DB_NAME=outpost_$SHARD

export TZ=UTC
export OUTPOST_DB_URL=jdbc:postgresql://localhost:$DB_PORT/$DB_NAME
export OUTPOST_PUBLIC_URL=https://errors.example.test/outpost/
export OUTPOST_MANAGEMENT_PORT=$((18201 + SHARD))
export OUTPOST_INGEST_SPOOL_DIRECTORY=$WORK/spool-$SHARD
export OUTPOST_INGEST_LINGER_MILLIS=10
export OUTPOST_UPTIME_ENABLED=false

sql() { docker exec -i "$DB_CONTAINER" psql -v ON_ERROR_STOP=1 -q -U outpost "$@"; }

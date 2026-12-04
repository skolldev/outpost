#!/usr/bin/env bash
set -euo pipefail

root="$(git rev-parse --show-toplevel)"
cd "$root/server"

checkout="${root##*/}"
name="outpost-bench-db-${checkout//[^a-zA-Z0-9_.-]/-}"

remove() {
  docker rm --force --volumes "$name" >/dev/null 2>&1 || true
}

if [ "${1:-}" = stop ]; then
  remove
  echo "$name removed."
  exit 0
fi

scale="${1:-1.0}"
log="build/bench-db.log"
mkdir -p build

give_up() {
  echo "bench-db.sh failed: $1"
  echo
  went_wrong=$(sed -n '/^\* What went wrong:/,/^\* Try:/p' "$log" | sed '/^\* Try:/d')
  if [ -n "$went_wrong" ]; then
    echo "$went_wrong"
  else
    tail -20 "$log"
  fi
  echo
  echo "Full log: server/$log"
  exit 1
}

remove
trap remove EXIT

docker run --detach --rm --name "$name" \
  --shm-size=2147483648 \
  --publish 127.0.0.1::5432 \
  --env POSTGRES_USER=test --env POSTGRES_PASSWORD=test --env POSTGRES_DB=test \
  postgres:17-alpine postgres \
  -c shared_buffers=1GB \
  -c effective_cache_size=3GB \
  -c work_mem=32MB \
  -c maintenance_work_mem=512MB \
  -c max_wal_size=8GB \
  -c synchronous_commit=off \
  >"$log" 2>&1 || give_up "docker could not start $name."

accepting=""
for _ in $(seq 1 120); do
  if docker exec "$name" pg_isready --quiet --host 127.0.0.1 --username test --dbname test >>"$log" 2>&1; then
    accepting=yes
    break
  fi
  sleep 0.5
done
[ -n "$accepting" ] || give_up "Postgres in $name accepted no connection within a minute."

address=$(docker port "$name" 5432/tcp | head -1)
port="${address##*:}"

./gradlew benchDatabase "-Pbench.scale=$scale" "-Pbench.jdbcUrl=jdbc:postgresql://127.0.0.1:$port/test" \
  >>"$log" 2>&1 || give_up "seeding at scale $scale did not finish."

trap - EXIT
echo "Seeded at scale $scale. Query it with: docker exec -i $name psql -U test -d test (remove it with: server/scripts/bench-db.sh stop)"

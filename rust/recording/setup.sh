#!/usr/bin/env bash
# Builds the Java server with the tests' small UI bundle, and a template database that every recording starts from.
. "$(dirname "$0")/lib.sh"

"$ROOT/server/gradlew" -p "$ROOT/server" -q bootJar
cp "$ROOT/server/build/libs/outpost.jar" "$JAR"
rm -rf "$WORK/bundle" && mkdir -p "$WORK/bundle/BOOT-INF/classes"
cp -R "$ROOT/server/src/test/resources/static" "$WORK/bundle/BOOT-INF/classes/static"
(cd "$WORK/bundle" && zip -qr "$JAR" BOOT-INF)

docker rm -f "$DB_CONTAINER" >/dev/null 2>&1 || true
docker run -d --rm --name "$DB_CONTAINER" -e POSTGRES_USER=outpost -e POSTGRES_PASSWORD=outpost -e POSTGRES_DB="$DB_NAME" -e POSTGRES_HOST_AUTH_METHOD=trust \
	-p "127.0.0.1:$DB_PORT:5432" postgres:17-alpine postgres -c random_page_cost=1.1 -c fsync=off >/dev/null
until docker exec "$DB_CONTAINER" pg_isready -q -h 127.0.0.1 -U outpost; do sleep 0.2; done

PORT=${RECORDING_SETUP_PORT:-18200}
OUTPOST_ADMIN_EMAIL=admin@local OUTPOST_ADMIN_PASSWORD=change-me java -jar "$JAR" --server.port="$PORT" >"$WORK/setup.log" 2>&1 &
SERVER=$!
trap 'kill $SERVER 2>/dev/null || true' EXIT
for _ in $(seq 120); do
	kill -0 $SERVER || { tail -30 "$WORK/setup.log"; exit 1; }
	curl -sf -o /dev/null "http://localhost:$PORT/healthz" && break
	sleep 0.5
done
kill $SERVER && wait $SERVER || true
trap - EXIT

sql -d "$DB_NAME" -1 <"$(dirname "$0")/seed.sql"
sql -d postgres -c "ALTER DATABASE $DB_NAME RENAME TO outpost_seeded"
echo "ready: $JAR and database outpost_seeded on port $DB_PORT"

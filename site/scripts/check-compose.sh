#!/usr/bin/env bash
# Starts src/examples/compose.yml as a reader would, then checks that Outpost
# becomes ready and that the admin can sign in. It runs the image the file pins,
# or the one passed as the first argument:
#   scripts/check-compose.sh [image]
# Set OUTPOST_PORT when port 8080 is taken. The containers and their volume are
# removed at the end.
set -euo pipefail

cd "$(dirname "$0")/.."
image="${1:-}"
port="${OUTPOST_PORT:-}"
url="http://localhost:${port:-8080}"
deadline=120

override=$(mktemp)
echo "services: { outpost: { ${image:+image: \"$image\",} ${port:+ports: !override [\"$port:8080\"]} } }" > "$override"

compose() {
  docker compose -p outpost-compose-check -f src/examples/compose.yml -f "$override" "$@"
}

finish() {
  status=$?
  if [ "$status" -ne 0 ]; then
    compose ps --all || true
    compose logs --no-color --tail 200 || true
  fi
  compose down --volumes --timeout 10 >/dev/null 2>&1 || true
  rm -f "$override"
  exit "$status"
}
trap finish EXIT

fail() {
  echo "::error::$1"
  exit 1
}

compose up -d --quiet-pull

# Not `up --wait`: the image is distroless and has no healthcheck, so Compose
# counts Outpost as up as soon as its process starts.
SECONDS=0
for path in /healthz /readyz; do
  until curl -fsS --max-time 5 -o /dev/null "$url$path" 2>/dev/null; do
    [ "$SECONDS" -lt "$deadline" ] || fail "$path did not answer 200 within $deadline seconds."
    sleep 1
  done
  echo "$path answered after $SECONDS seconds."
done

role=$(compose config --format json \
  | jq '.services.outpost.environment | {email: .OUTPOST_ADMIN_EMAIL, password: .OUTPOST_ADMIN_PASSWORD}' \
  | curl -sS --max-time 10 --json @- "$url/api/internal/auth/login" \
  | jq -r '.role // empty') || fail "The sign-in request failed."
[ "$role" = admin ] || fail "The admin in compose.yml could not sign in."
echo "The admin signed in."

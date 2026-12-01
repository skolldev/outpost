#!/usr/bin/env bash
set -euo pipefail

base="${1:?usage: check-migration-order.sh <base-ref>}"
dir="server/src/main/resources/db/migration"

version() {
  basename "$1" | sed -E 's/^V([0-9]+)__.*/\1/'
}

highest_on_base=0
while read -r file; do
  [ -n "$file" ] || continue
  v=$(version "$file")
  [ "$v" -gt "$highest_on_base" ] && highest_on_base=$v
done < <(git ls-tree --name-only "$base" "$dir/" | grep -E '/V[0-9]+__[^/]+\.sql$' || true)

status=0
while read -r file; do
  [ -n "$file" ] || continue
  v=$(version "$file")
  if [ "$v" -le "$highest_on_base" ]; then
    echo "$file: V$v is not above V$highest_on_base, the highest migration on $base. Renumber it to V$((highest_on_base + 1)) or later."
    status=1
  fi
done < <(git diff --diff-filter=A --name-only "$base...HEAD" -- "$dir/" | grep -E '/V[0-9]+__[^/]+\.sql$' || true)

[ "$status" -eq 0 ] && echo "New migrations sort above V$highest_on_base on $base."
exit "$status"

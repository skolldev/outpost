#!/usr/bin/env bash
set -euo pipefail

cd "$(git rev-parse --show-toplevel)/server"

[ $# -gt 0 ] || set -- check

log="build/check.log"
mkdir -p build
started=$(mktemp build/check-started.XXXXXX)
trap 'rm -f "$started"' EXIT

base="origin/main"
git fetch --quiet origin main >/dev/null 2>&1 &
fetch=$!

warn_when_behind_base() {
  local waited=0 behind
  while kill -0 "$fetch" 2>/dev/null && [ "$waited" -lt 25 ]; do
    sleep 0.2
    waited=$((waited + 1))
  done
  kill "$fetch" 2>/dev/null || true
  wait "$fetch" 2>/dev/null || true
  behind=$(git rev-list --count "HEAD..$base" 2>/dev/null || echo 0)
  if [ "$behind" -eq 1 ]; then
    echo "This branch is 1 commit behind $base: merge or rebase before you diff or review against it."
  elif [ "$behind" -gt 1 ]; then
    echo "This branch is $behind commits behind $base: merge or rebase before you diff or review against it."
  fi
}

status=0
./gradlew "$@" >"$log" 2>&1 || status=$?

if [ "$status" -eq 0 ]; then
  echo "./gradlew $* passed."
  warn_when_behind_base
  exit 0
fi

summarise_failures=$(cat <<'AWK'
function decode(s) {
  gsub(/&lt;/, "<", s); gsub(/&gt;/, ">", s); gsub(/&quot;|&#34;/, "\"", s); gsub(/&apos;|&#39;/, "'", s)
  gsub(/&#9;/, " ", s); gsub(/&amp;/, "\\&", s)
  return s
}
function attribute(line, key) {
  if (match(line, key "=\"[^\"]*\"")) return substr(line, RSTART + length(key) + 2, RLENGTH - length(key) - 3)
  return ""
}
function report() {
  printf "%s > %s%s\n", owner, name, shown
  if (frame != "") printf "  %s\n", frame
  print ""
  inside = 0
}
/<testcase / { name = decode(attribute($0, "name")); owner = attribute($0, "classname"); sub(/.*\./, "", owner) }
/<(failure|error) / {
  count = split(attribute($0, "message"), lines, /&#10;/)
  shown = ""; kept = 0; cut = 0; frame = ""; inside = 1
  for (i = 1; i <= count; i++) {
    line = decode(lines[i])
    if (line ~ /^[[:space:]]*$/) continue
    if (length(line) > 200 || kept == 8) cut = 1
    if (kept == 8) break
    shown = shown "\n  " substr(line, 1, 200)
    kept++
  }
  if (cut) shown = shown "\n  (message cut; the whole of it is in server/build/check.log)"
  if ($0 ~ /\/>[[:space:]]*$/) report()
  next
}
inside && frame == "" && /^[[:space:]]*at dev\.outpost\./ { frame = $0; sub(/^[[:space:]]*/, "", frame) }
inside && /<\/(failure|error)>/ { report() }
AWK
)

failures=$(find build/test-results -name 'TEST-*.xml' -newer "$started" -exec awk "$summarise_failures" {} + 2>/dev/null || true)

echo "./gradlew $* failed (exit $status)."
echo
if [ -n "$failures" ]; then
  echo "$failures"
else
  went_wrong=$(sed -n '/^\* What went wrong:/,/^\* Try:/p' "$log" | sed '/^\* Try:/d')
  if [ -n "$went_wrong" ]; then
    echo "$went_wrong"
  else
    tail -20 "$log"
  fi
fi
echo
echo "Full log: server/$log"
warn_when_behind_base
exit "$status"

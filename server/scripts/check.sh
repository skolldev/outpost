#!/usr/bin/env bash
set -euo pipefail

cd "$(git rev-parse --show-toplevel)/server"

[ $# -gt 0 ] || set -- check

log="build/check.log"
mkdir -p build
started=$(mktemp build/check-started.XXXXXX)
trap 'rm -f "$started"' EXIT

status=0
./gradlew "$@" >"$log" 2>&1 || status=$?

if [ "$status" -eq 0 ]; then
  echo "./gradlew $* passed."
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
  shown = ""; kept = 0; frame = ""; inside = 1
  for (i = 1; i <= count && kept < 8; i++) {
    line = decode(lines[i])
    if (line ~ /^[[:space:]]*$/) continue
    shown = shown "\n  " substr(line, 1, 200)
    kept++
  }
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
exit "$status"

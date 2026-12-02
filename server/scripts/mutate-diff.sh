#!/usr/bin/env bash
set -euo pipefail

if [ $# -gt 1 ] || [[ "${1:-}" == -* ]]; then
  echo "Usage: $0 [base-ref]" >&2
  exit 2
fi

base="${1:-origin/main}"

cd "$(git rev-parse --show-toplevel)"

sources="server/src/main/java"
merge_base=$(git merge-base "$base" HEAD)

changed=$({
  git diff --name-only --diff-filter=AMR "$merge_base" -- "$sources"
  git ls-files --others --exclude-standard -- "$sources"
} | grep '\.java$' | sort -u || true)

if [ -z "$changed" ]; then
  echo "No production classes changed against $base."
  exit 0
fi

class_names=$(sed -E "s|^$sources/||; s|\.java$||; s|/|.|g" <<<"$changed")
classes=$(sed -E 's|(.*)|\1,\1$*|' <<<"$class_names" | paste -sd, -)

tests=$(sed -E 's|\.[^.]+$|.*|' <<<"$class_names" | sort -u | paste -sd, -)

report_dir="server/build/reports/pitest"
report="$report_dir/mutations.xml"
log="server/build/pitest.log"
rm -f "$report"

echo "Mutating: $(paste -sd' ' - <<<"$class_names")"
echo "Tests:    $tests"

if ! (cd server && ./gradlew pitest "-Ppit.classes=$classes" "-Ppit.tests=$tests") >"$log" 2>&1; then
  echo "PIT failed. Full log: $log" >&2
  grep -E 'SEVERE|did not pass without mutation|What went wrong' -A3 "$log" | cut -c1-400 >&2 || tail -20 "$log" >&2
  exit 1
fi

if [ ! -f "$report" ]; then
  echo "PIT found nothing to mutate in the changed classes."
  exit 0
fi

killed_by_class_setup="/status='KILLED'.*\[(nested-)?class:[^]<]*\]<\/killingTest>/s/status='KILLED'/status='KILLED_IN_SETUP'/"

mutants=$(sed -E "$killed_by_class_setup" "$report" |
  sed -nE "s|.*status='([A-Z_]+)'.*<sourceFile>([^<]+)</sourceFile><mutatedClass>([^<]+)\.[^.<]+</mutatedClass>.*<lineNumber>([0-9]+)</lineNumber>.*<description>([^<]*)</description>.*|\1 \3/\2:\4 \5|p" |
  sed -e 's|&lt;|<|g; s|&gt;|>|g; s|&quot;|"|g; s|&apos;|'"'"'|g; s|&amp;|\&|g')

if [ -z "$mutants" ]; then
  echo "PIT found nothing to mutate in the changed classes."
  exit 0
fi

echo
cut -d' ' -f1 <<<"$mutants" | sort | uniq -c | awk '{ printf "%s%s %s", sep, $1, $2; sep = ", " } END { print "" }'
echo

unkilled=$(grep -v '^KILLED ' <<<"$mutants" || true)
if [ -z "$unkilled" ]; then
  echo "Every mutant was killed."
else
  awk -v sources="$sources" '{ path = $2; sub(/\/[^\/]*$/, "", path); gsub(/\./, "/", path); file = $2; sub(/^.*\//, "", file); $2 = sources "/" path "/" file; print }' <<<"$unkilled" |
    sort -t: -k1,1 -k2,2n
fi

echo
echo "HTML report: $report_dir/index.html"

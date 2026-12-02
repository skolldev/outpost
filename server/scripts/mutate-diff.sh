#!/usr/bin/env bash
set -euo pipefail

if [ $# -gt 1 ] || [[ "${1:-}" == -* ]]; then
  echo "Usage: $0 [base-ref]" >&2
  exit 2
fi

base="${1:-origin/main}"

cd "$(git rev-parse --show-toplevel)"

main_sources="server/src/main/java"
test_sources="server/src/test/java"
merge_base=$(git merge-base "$base" HEAD)

changed=$({
  git -c core.quotePath=false diff --name-only --diff-filter=AMR "$merge_base" -- "$main_sources"
  git -c core.quotePath=false ls-files --others --exclude-standard -- "$main_sources"
} | grep '\.java$' | sort -u || true)

if [ -z "$changed" ]; then
  echo "No production classes changed against $base."
  exit 0
fi

top_level_types() {
  local file="$1" package names name
  package=$(dirname "${file#"$main_sources"/}" | tr / .)
  names=$(sed -nE 's/^((public|final|abstract|sealed|non-sealed|strictfp) )*(class|record|interface|enum|@interface) ([^ <({]+).*/\4/p' "$file")
  [ -n "$names" ] || names=$(basename "$file" .java)
  while IFS= read -r name; do echo "$package.$name"; done <<<"$names"
}

class_names=$(while IFS= read -r file; do top_level_types "$file"; done <<<"$changed" | sort -u)
class_globs=$(sed -E 's|(.*)|\1,\1$*|' <<<"$class_names" | paste -sd, -)

package_paths=$(sed -E "s|^$main_sources/||; s|/[^/]*$||" <<<"$changed" | sort -u)
test_classes=$(while IFS= read -r package_path; do
  for test_file in "$test_sources/$package_path"/*.java; do
    [ -e "$test_file" ] || continue
    test_file="${test_file#"$test_sources"/}"
    tr / . <<<"${test_file%.java}"
  done
done <<<"$package_paths" | paste -sd, -)

echo "Mutating: $(paste -sd' ' - <<<"$class_names")"
echo "Tests in: $(tr / . <<<"$package_paths" | paste -sd' ' -)"

if [ -z "$test_classes" ]; then
  echo "No tests sit in the packages of the changed classes."
  exit 0
fi

report_dir="server/build/reports/pitest"
report="$report_dir/mutations.xml"
log="server/build/pitest.log"
mkdir -p "$(dirname "$log")"
rm -f "$report"

if ! (cd server && ./gradlew pitest "-Ppit.classes=$class_globs" "-Ppit.tests=$test_classes") >"$log" 2>&1; then
  echo "PIT failed. Full log: $log" >&2
  grep -E 'SEVERE|did not pass without mutation|What went wrong' -A3 "$log" | cut -c1-400 >&2 || tail -20 "$log" >&2
  exit 1
fi

killed_by_class_setup="/status='KILLED'.*\[(nested-)?class:[^]<]*\]<\/killingTest>/s/status='KILLED'/status='KILLED_IN_SETUP'/"

mutants=""
if [ -f "$report" ]; then
  mutants=$(sed -E "$killed_by_class_setup" "$report" |
    sed -nE "s|.*status='([A-Z_]+)'.*<sourceFile>([^<]+)</sourceFile><mutatedClass>([^<]+)\.[^.<]+</mutatedClass>.*<lineNumber>([0-9]+)</lineNumber>.*<description>([^<]*)</description>.*|\1 \3/\2:\4 \5|p" |
    sed -e 's|&#60;|<|g; s|&#62;|>|g; s|&#34;|"|g; s|&#39;|'"'"'|g; s|&#38;|\&|g')
fi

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
  awk -v sources="$main_sources" '{ path = $2; sub(/\/[^\/]*$/, "", path); gsub(/\./, "/", path); file = $2; sub(/^.*\//, "", file); $2 = sources "/" path "/" file; print }' <<<"$unkilled" |
    sort -t: -k1,1 -k2,2n
fi

echo
echo "HTML report: $report_dir/index.html"

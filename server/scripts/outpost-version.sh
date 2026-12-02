#!/usr/bin/env bash
set -euo pipefail

commit="${1:-HEAD}"
build_file="server/build.gradle"

version_line() {
  git show "$1:$build_file" | grep -E "^version = '[^']+'$" || {
    echo "No \"version = '...'\" line in $build_file at $1." >&2
    exit 1
  }
}

if ! git rev-parse --verify --quiet "$commit^" >/dev/null; then
  echo "Cannot read the parent of $commit. Check out with fetch-depth: 2 or more." >&2
  exit 1
fi

line=$(version_line "$commit")
version=$(sed -E "s/^version = '([^']+)'$/\1/" <<<"$line")

if [ "$version" != "0.0.0" ] && [ "$line" != "$(version_line "$commit^")" ]; then
  echo "$version"
else
  echo "$version+$(git rev-parse --short=7 "$commit")"
fi

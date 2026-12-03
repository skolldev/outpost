#!/usr/bin/env bash
set -euo pipefail

server="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
(cd "$server" && ./gradlew --quiet :buildSrc:jar)
exec "${JAVA_HOME:+$JAVA_HOME/bin/}java" -cp "$server/buildSrc/build/libs/buildSrc.jar" dev.outpost.build.mutation.MutateDiff "$@"

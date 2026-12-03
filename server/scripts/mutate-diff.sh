#!/usr/bin/env bash
set -euo pipefail

server="$(git rev-parse --show-toplevel)/server"
(cd "$server" && ./gradlew --quiet :buildSrc:jar)
exec "${JAVA_HOME:+$JAVA_HOME/bin/}java" -cp "$server/buildSrc/build/libs/buildSrc.jar" dev.outpost.build.mutation.MutateDiff "$@"

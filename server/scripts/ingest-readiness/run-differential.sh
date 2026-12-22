#!/usr/bin/env bash
set -euo pipefail

repo="$(git rev-parse --show-toplevel)"
base="${BASELINE:-e4d5fc18}"
work="${1:-$(mktemp -d)}/differential"
rm -rf "$work"
mkdir -p "$work"
tar -C "$repo" --exclude=server/build --exclude=server/.gradle --exclude=server/buildSrc/build -cf - server docs docker-compose.yml .claude/agents | tar -C "$work" -xf -

main="server/src/main/java/dev/outpost"
tests="$work/server/src/test/java/dev/outpost"
git -C "$repo" show "$base:$main/pipeline/EventStore.java" | sed 's/\bEventStore\b/BaselineEventStore/g; s/[[:<:]]EventStore[[:>:]]/BaselineEventStore/g; s/mapper\.writeValueAsString(event\.data())/event.data()/; /^@Component/d' >"$tests/pipeline/BaselineEventStore.java"
git -C "$repo" show "$base:$main/ingest/EnvelopeParser.java" | sed 's/[[:<:]]EnvelopeParser[[:>:]]/BaselineEnvelopeParser/g; /^@Component/d' >"$tests/ingest/BaselineEnvelopeParser.java"
cp "$repo/server/scripts/ingest-readiness/differential/EventStoreDifferentialTest.java" "$tests/pipeline/"
cp "$repo/server/scripts/ingest-readiness/differential/EnvelopeParserDifferentialTest.java" "$tests/ingest/"

cd "$work/server"
./gradlew test --rerun --tests '*DifferentialTest' -i 2>&1 | tee "$work/differential.log" | grep -E 'DIFFERENTIAL|FAILED|BUILD|error:|Error|seed' | head -60

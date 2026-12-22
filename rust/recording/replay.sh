#!/usr/bin/env bash
# Replays rust/app-cases in the three shards they were recorded in: against rust/app by default, or
# `replay.sh original`. `replay.sh --whole` sends every case to one server in order, as `app lift` does.
. "$(dirname "$0")/lib.sh"

BUILD=(--build "$ROOT/rust/app/target/debug/outpost")
SHARDS=(0 1 2)
for option in "$@"; do
	case $option in
		original) BUILD=() ;;
		--whole) SHARDS=(whole) ;;
		*) echo "unknown option $option" >&2; exit 2 ;;
	esac
done
[ ${#BUILD[@]} = 0 ] || cargo build -q --manifest-path "$ROOT/rust/app/Cargo.toml"
RUNS=$WORK/replay-${SHARDS[0]}
rm -rf "$RUNS"

replay() {
	local dir=$RUNS/$1 number=${1/whole/3} shard=$1
	mkdir -p "$dir/rust/app-cases/http" && ln -s "$ROOT/rust/recording" "$dir/rust/recording"
	[ "$shard" != whole ] || shard=
	# shellcheck disable=SC2086
	python3 -B "$ROOT/rust/recording/cases.py" $shard | python3 -B "$ROOT/rust/recording/shard.py" "$ROOT/rust/app-cases" "$dir/rust/app-cases"
	cd "$dir" && RECORDING_SHARD=$number OUTPOST_MANAGEMENT_PORT=$((18201 + number)) \
		OUTPOST_DB_URL=jdbc:postgresql://localhost:$DB_PORT/outpost_$number OUTPOST_INGEST_SPOOL_DIRECTORY=$WORK/spool-$number \
		rust-anything app replay . ${BUILD[@]+"${BUILD[@]}"}
}

pids=()
for shard in "${SHARDS[@]}"; do
	(replay "$shard" >"$WORK/replay-$shard.log" 2>&1) &
	pids+=($!)
done
failed=0
for i in "${!pids[@]}"; do
	wait "${pids[$i]}" || failed=1
	echo "shard ${SHARDS[$i]}: $(grep -E 'cases passed|^error|Fallback' "$WORK/replay-${SHARDS[$i]}.log" | tr '\n' ' ')"
	echo "  $RUNS/${SHARDS[$i]}/rust/app-cases/replay-report.md"
done
exit $failed

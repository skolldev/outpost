#!/usr/bin/env bash
set -uo pipefail

cd "$(dirname "$0")" || exit
work="${WORK:-/private/tmp/outpost-readiness}"
python3 variants.py 3 >"$work/variants.log" 2>&1
python3 capacity.py 2 >"$work/capacity.log" 2>&1
python3 matrix.py 3 >"$work/matrix.log" 2>&1

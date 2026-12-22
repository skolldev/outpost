#!/usr/bin/env bash
# Installs the ui/ dependencies of the checkout a Claude Code session is working in.
# Silent on success. On failure it hands Claude one line and still exits 0.
#
# The checkout comes from `cwd` in the hook's JSON input, not from the directory
# the hook runs in: the desktop app runs hooks in the main checkout even when the
# session is in a worktree.
set -uo pipefail

input=$(cat)

case $input in
  *'"PostToolUse"'*) event=PostToolUse ;;
  *) event=SessionStart ;;
esac

# Claude sees plain stdout from SessionStart but not from PostToolUse; it sees this from both.
fail() {
  printf '{"hookSpecificOutput":{"hookEventName":"%s","additionalContext":"%s"}}\n' "$event" "$1"
  exit 0
}

if ! cwd=$(node -p 'JSON.parse(require("fs").readFileSync(0, "utf8")).cwd' <<<"$input" 2>/dev/null) ||
  ! root=$(git -C "$cwd" rev-parse --show-toplevel 2>/dev/null); then
  fail "ui/ dependencies not installed, checkout not found: run pnpm install in ui/ before any ng/tsc/eslint/changelog command."
fi

[ -f "$root/ui/package.json" ] || exit 0

if ! cd "$root/ui" || ! CI=true pnpm install --frozen-lockfile >/dev/null 2>&1; then
  fail "pnpm install failed in ui/: run it there before any ng/tsc/eslint/changelog command."
fi

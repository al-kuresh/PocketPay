#!/usr/bin/env bash
# Self-check for check-all.sh, with stub npm and node (nothing real runs): the order of the steps,
# that it stops at the first failure, and its exit code.
set -u
ROOT=$(cd "$(dirname "$0")/.." && pwd)
STUBS=$(mktemp -d) || exit 1
trap 'rm -rf "$STUBS"' EXIT
cat > "$STUBS/npm" <<'STUB'
#!/bin/sh
# Log the call as "<dir> <args>"; fail when it is $FAIL_ON.
echo "$(basename "$PWD") $*" >> "$STUB_LOG"
[ "$(basename "$PWD") $*" = "$FAIL_ON" ] && exit 1
exit 0
STUB
cat > "$STUBS/node" <<'STUB'
#!/bin/sh
# Log the call as "node <args>"; fail when it is $FAIL_ON.
echo "node $*" >> "$STUB_LOG"
[ "node $*" = "$FAIL_ON" ] && exit 1
exit 0
STUB
chmod +x "$STUBS/npm" "$STUBS/node"
fail=0

run() { # $1: the call that fails. Sets $code and $calls.
  export STUB_LOG="$STUBS/log" FAIL_ON="$1"
  : > "$STUB_LOG"
  PATH="$STUBS:$PATH" bash "$ROOT/scripts/check-all.sh" > /dev/null 2>&1
  code=$?
  calls=$(paste -sd'|' "$STUB_LOG")
}

run "none"
[ "$code" = 0 ] || { echo "FAIL: all steps pass, but the exit code is $code"; fail=1; }
[ "$calls" = "server run test:coverage|server run lint|server run typecheck|client run test:coverage|client run lint|client run typecheck|client run build|node design/check-tokens.mjs" ] ||
  { echo "FAIL: wrong order: $calls"; fail=1; }

run "server run lint"
[ "$code" != 0 ] || { echo "FAIL: a failing step exited 0"; fail=1; }
[ "$calls" = "server run test:coverage|server run lint" ] || { echo "FAIL: didn't stop at the first failure: $calls"; fail=1; }

run "node design/check-tokens.mjs"
[ "$code" != 0 ] || { echo "FAIL: a failing last step exited 0"; fail=1; }

[ "$fail" = 0 ] && echo "check-all self-check: PASS" || exit 1

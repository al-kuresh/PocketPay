#!/usr/bin/env bash
# Every check, in order and one at a time (the laptop has 7.1 GB), stopping at the first failure.
# Usage: scripts/check-all.sh   (from anywhere; the server tests need the Docker Postgres up)
set -uo pipefail
cd "$(dirname "$0")/.." || exit 1

# The test steps run the whole suite with the coverage minimums, as CI does (docs/design.md §12).
STEPS=(
  "server|npm run test:coverage"
  "server|npm run lint"
  "server|npm run typecheck"
  "client|npm run test:coverage"
  "client|npm run lint"
  "client|npm run typecheck"
  "client|npm run build"
  ".|node design/check-tokens.mjs"
)
results=()

summary() {
  echo
  echo "== Summary =="
  printf '%s\n' "${results[@]}"
}

for step in "${STEPS[@]}"; do
  dir=${step%%|*} cmd=${step#*|}
  echo
  echo "== $dir: $cmd =="
  start=$SECONDS
  if (cd "$dir" && $cmd); then
    results+=("PASS  $dir: $cmd ($((SECONDS - start)) s)")
  else
    results+=("FAIL  $dir: $cmd ($((SECONDS - start)) s)")
    summary
    exit 1
  fi
done
summary

#!/usr/bin/env bash
# Every check, in order and one at a time (the laptop has 7.1 GB), stopping at the first failure.
# Usage: scripts/check-all.sh   (from anywhere; the server and e2e tests need the Docker Postgres up)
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
  ".|node --test scripts/flake-summary.test.mjs"
  ".|node --test scripts/workflow-guard.test.mjs"
  "e2e|npm run test:unit"
  "e2e|npm run lint"
  "e2e|npm run typecheck"
  # Last, the slowest: resets pocketpay_e2e, starts its own API (:4100) and Vite (:5273), runs Playwright.
  "e2e|npm test"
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

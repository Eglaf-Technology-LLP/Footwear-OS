#!/bin/sh
# Runs every check side by side: types, unit tests, database tests, browser tests.
# PW_PORT and PW_CHROMIUM_PATH are passed on to Playwright.
out=$(mktemp -d)
npx tsc --noEmit > "$out/types" 2>&1 & a=$!
npx vitest run src > "$out/unit" 2>&1 & b=$!
npx vitest run tests > "$out/database" 2>&1 & c=$!
npx playwright test --output "test-results/run" "$@" > "$out/browser" 2>&1 & d=$!
bad=0
for pair in "types $a" "unit $b" "database $c" "browser $d"; do
  set -- $pair
  if wait "$2"; then echo "$1: ok"; else echo "$1: FAILED"; tail -80 "$out/$1"; bad=1; fi
done
grep -hE "Tests  |[0-9]+ passed" "$out"/* | sed 's/^ */  /'
exit $bad

#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
project=$(mktemp -d "$COMB_EVIDENCE/read.XXXXXXXX")
cp tests/reader/package.blood tests/reader/check.blood tests/reader/motion.c src/vault.blood "$project"
cd "$project"
BLOOD_NO_VERDICT_CACHE=1 blood test --release > verdict.log 2>&1 || { cat verdict.log; exit 1; }
cat verdict.log
grep -E '^ok .*picked=1 executed=1 passed=1 failed=0 skipped=0 refused=0$' verdict.log > /dev/null

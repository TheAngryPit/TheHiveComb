#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
project=$(mktemp -d "$COMB_EVIDENCE/sqlite.XXXXXXXX")
cp tests/sqlite/package.blood tests/sqlite/check.blood src/sqlite.c src/sqlite.blood \
  src/schema.blood src/db.blood src/measurement_db.blood src/jsjson.blood "$project"
cd "$project"
blood check
BLOOD_NO_VERDICT_CACHE=1 blood test --release > verdict.log 2>&1 || { cat verdict.log; exit 1; }
cat verdict.log
grep -E '^ok .*picked=6 executed=6 passed=6 failed=0 skipped=0 refused=0$' verdict.log > /dev/null

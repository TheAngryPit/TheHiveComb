#!/bin/sh
suite=check
. "$(dirname "$0")/common.sh"
compiler=${CC:-cc}
native_units() (
  cd src
  blood lint
  blood test --list
  BLOOD_NO_VERDICT_CACHE=1 blood test --release > "$COMB_EVIDENCE/verdict.log" 2>&1 || { cat "$COMB_EVIDENCE/verdict.log"; exit 1; }
  cat "$COMB_EVIDENCE/verdict.log"
  grep -E '^ok .*picked=45 executed=45 passed=45 failed=0 skipped=0 refused=0$' "$COMB_EVIDENCE/verdict.log" > /dev/null
)
run units native_units
run owner-layout node tests/owner-layout.mjs
run agent-scope node tests/agent-scope.mjs
for t in compact compact-plugin inline visibility-bitmap full-view; do
  run "$t" node "tests/$t.mjs"
done
if [ "${COMB_CHECK_WATCH:-0}" = 1 ]; then
  run watch-events node tests/watch-events.mjs
fi
run outcomes node tests/outcomes.mjs
for t in procedure alternate-query focused-discovery discovery-criteria; do
  run "$t" node "tests/$t.mjs"
done
run gemma-delivery python3 -B ../../bench/rosetta/gemma4/test_delivery.py
run file-race sh tests/reader.sh
run metadata node tests/metadata.mjs
run shutdown-build "$compiler" -O2 -Wall -Wextra -Werror tests/shutdown.c src/provider.c src/local.c -lllhttp -lcurl -lcrypto -o "$proof/shutdown-test"
run shutdown "$proof/shutdown-test"
run oversize-build "$compiler" -O2 -Wall -Wextra -Werror tests/oversize.c src/provider.c src/local.c -lllhttp -lcurl -lcrypto -o "$proof/oversize-test"
run oversize "$proof/oversize-test"
run sqlite-build "$compiler" -Wall -Wextra -Werror -fsyntax-only src/sqlite.c
run sqlite-wal sh tests/sqlite.sh
for t in lifecycle interoperability lock cap concurrent opening waiting interrupt idle; do
  run "storage-$t" node "tests/storage-$t.mjs"
done
run storage-stream node tests/storage-idle.mjs --stream
for t in launcher rebind contract scope membership categories files refresh details markers cross-views usage composite-call parallel metadata-parity complex-keys long-flow-keys yaml-presentation yaml-alias-occurrences yaml-collisions yaml-variations yaml-timestamps yaml-fallback yaml-hostile locale limits ranking history renewal approvals deferred disconnect fallback-abort; do
  run "$t" node "tests/$t.mjs"
done
run rank-protocol node tests/rank-protocol.mjs
run rank-large node tests/ranking.mjs --large
run rank-pressure node tests/rank-pressure.mjs
run transport node tests/transport.mjs --with-load
run preload node tests/jev.mjs --measure
run preload-rosetta node tests/jev.mjs --measure --rosetta
for mode in standard rosetta; do
  set --
  if [ "$mode" = rosetta ]; then set -- --rosetta; fi
  run "hints-$mode" node tests/hints.mjs "$@"
  run "groups-$mode" node tests/hints.mjs "$@" --big
  run "labels-$mode" node tests/hints.mjs "$@" --labels
  run "many-labels-$mode" node tests/hints.mjs "$@" --labels --big
  run "unoffered-small-$mode" node tests/hints.mjs "$@" --labels --off-list
  run "unoffered-large-$mode" node tests/hints.mjs "$@" --labels --big --off-list
  run "literal-undefined-$mode" node tests/hints.mjs "$@" --labels --off-list --literal-undefined
done
export COMB_TEST_HINT=1 COMB_TEST_PRELOAD=1
run adapters node tests/adapters.mjs
run hooks node tests/live-hooks.mjs
run wire node tests/app-gate.mjs
run reference node tests/reference.mjs
run turnover node tests/turnover.mjs 1
run recovery node tests/recovery.mjs
finish_proof

#!/bin/sh
set -eu

cd "$(dirname "$0")/.."
export COMB_BINARY="${COMB_BINARY:-$PWD/out/comb-gateway}"
platform="$(node -p 'process.platform + "-" + process.arch')"
export COMB_HOOK="${COMB_HOOK:-$PWD/../../dist/src/native/comb-hook-$platform}"
test -x "$COMB_BINARY" || { echo "Missing Blood gateway: $COMB_BINARY" >&2; exit 1; }
test -f ../../dist/src/cli.js || { echo 'Build the Node gateway first.' >&2; exit 1; }

# The fixture starts the Blood executable directly, with no Node on its PATH.
# The provider in these tests is a loopback fixture, not the live Jev service.
for test in contract scope metadata-parity jev live-hooks; do
  echo "Comparing Node and Blood: $test"
  node "tests/$test.mjs"
done

node --test ../../integrations/pi/*.test.mjs ../../integrations/pi/roam/*.test.mjs
node tests/roam-vaults.mjs
node tests/owner-layout.mjs

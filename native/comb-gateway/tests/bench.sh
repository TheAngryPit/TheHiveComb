#!/bin/sh
suite=bench
. "$(dirname "$0")/common.sh"
rounds=${1:-10}
case "$rounds" in
  [1-9]|1[0-9]|20) ;;
  *) echo "Use between 1 and 20 pairs" >&2; exit 1 ;;
esac
export COMB_ACCOUNT="$proof/account"
run account-build "${CC:-cc}" -O2 -Wall -Wextra -Werror tests/account.c -o "$COMB_ACCOUNT"
for resources in 0 8 32; do
  run "load-$resources" node tests/consumer.mjs "$rounds" "$resources"
done
run discovery node tests/discovery.mjs "$rounds"
for size in 227 1024 2000; do
  run "vault-$size" node tests/pressure.mjs "$size" "$rounds"
done
run summary node tests/summarize.mjs "$proof" "$rounds"
finish_proof
cat "$proof/summary/stdout.log"

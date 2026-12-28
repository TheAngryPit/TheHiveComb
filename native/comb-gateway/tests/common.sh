set -eu
umask 077
cd "$(dirname "$0")/.."
export COMB_BASE="${COMB_BASE:-$(cd ../.. && pwd)}"
export COMB_BINARY="${COMB_BINARY:-$PWD/out/comb-gateway}"
: "${COMB_EVIDENCE:=$PWD/out/proofs}"
mkdir -p "$COMB_EVIDENCE"
proof=$(mktemp -d "$COMB_EVIDENCE/$suite.XXXXXXXX")
printf 'Evidence in %s\n' "$proof"
test -f "$COMB_BASE/dist/src/cli.js" || { echo 'Build the reference with npm run build first.' >&2; exit 1; }
test -x "$COMB_BINARY" || { echo 'Build the lab binary with sh build.sh first.' >&2; exit 1; }
unset CASE_GROUP COMB_ALTERNATE COMB_ACCOUNT COMB_TEST_REFRESH COMB_DISCOVERY_SIZE
unset COMB_HISTORY_ROUNDS COMB_ROUNDS COMB_TEST_HINT COMB_TEST_PRELOAD
export COMB_HOOK="${COMB_HOOK:-$COMB_BASE/dist/src/native/comb-hook-$(node -p 'process.platform+"-"+process.arch')}"
identity() {
  node tests/identity.mjs
}
identity > "$proof/identity.json"
run() {
  name=$1
  shift
  COMB_EVIDENCE="$proof/$name"
  export COMB_EVIDENCE
  mkdir "$COMB_EVIDENCE"
  log="$COMB_EVIDENCE/stdout.log"
  printf '%s ... ' "$name"
  if "$@" > "$log" 2>&1; then
    echo pass
  else
    echo "failed, see $log" >&2
    tail -25 "$log" >&2
    return 1
  fi
}
finish_proof() {
  identity > "$proof/after.json"
  cmp "$proof/identity.json" "$proof/after.json"
  echo "pass" > "$proof/result"
}

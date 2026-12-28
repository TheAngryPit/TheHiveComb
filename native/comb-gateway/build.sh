#!/bin/sh
set -eu
cd "$(dirname "$0")"
case "$(blood --version)" in
  "blood 0.0.25 "*) ;;
  *) echo 'The lab requires Blood 0.0.25' >&2; exit 1 ;;
esac
if [ "$(uname)" = Darwin ]; then
  mkdir -p src/include src/icu-lib
  for lib in libicui18n.dylib libicuuc.dylib; do
    cmp -s "/opt/homebrew/opt/icu4c/lib/$lib" "src/icu-lib/$lib" || cp -fL "/opt/homebrew/opt/icu4c/lib/$lib" src/icu-lib/
  done
  for header in llhttp.h yaml.h openssl; do
    cp -fRL /opt/homebrew/include/"$header" src/include/
  done
  cp -fRL /opt/homebrew/opt/icu4c/include/unicode src/include/
  export MACOSX_DEPLOYMENT_TARGET="${MACOSX_DEPLOYMENT_TARGET:-$(sw_vers -productVersion)}"
fi
mkdir -p out
cd src
blood check
blood build comb.main --"${MODE:-release}" -o ../out/comb-gateway

#!/bin/sh
set -eu
unset LD_PRELOAD LD_LIBRARY_PATH LD_AUDIT
here=$(CDPATH= cd -- "$(/usr/bin/dirname -- "$0")/.." && pwd -P)
lib=$here/lib
while IFS= read -r name; do
  [ -f "$lib/$name" ] || { printf 'Missing bundled library: %s\n' "$name" >&2; exit 1; }
done < "$lib/manifest"
loader=/lib64/ld-linux-x86-64.so.2
[ -x "$loader" ] || { echo 'Missing x86-64 glibc loader' >&2; exit 1; }
listing=$("$loader" --inhibit-cache --library-path "$lib" --list "$here/libexec/comb-gateway") || exit 1
while IFS= read -r line; do
  case "$line" in
    *' => '*)
      path=${line#* => }; path=${path% \(*}
      case "$path" in
        "$lib"/*|/lib/x86_64-linux-gnu/libc.so.6|/lib/x86_64-linux-gnu/libm.so.6|/lib/x86_64-linux-gnu/libresolv.so.2|/lib/x86_64-linux-gnu/libdl.so.2|/lib/x86_64-linux-gnu/libpthread.so.0|/lib/x86_64-linux-gnu/librt.so.1|/usr/lib/x86_64-linux-gnu/libc.so.6|/usr/lib/x86_64-linux-gnu/libm.so.6|/usr/lib/x86_64-linux-gnu/libresolv.so.2|/usr/lib/x86_64-linux-gnu/libdl.so.2|/usr/lib/x86_64-linux-gnu/libpthread.so.0|/usr/lib/x86_64-linux-gnu/librt.so.1) ;;
        *) printf 'Unbundled dependency: %s\n' "$path" >&2; exit 1 ;;
      esac ;;
  esac
done <<EOF
$listing
EOF
exec "$loader" --inhibit-cache --library-path "$lib" "$here/libexec/comb-gateway" "$@"

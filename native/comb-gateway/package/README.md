# Build a disposable gateway upgrade kit

This directory is for private testing. To **run** a kit, use the [operator guide](KIT.md). To build one, start from the [native gateway lab](../README.md). Run the commands below from `native/comb-gateway` with a clean, verified build of the target architecture. Keep the output outside the checkout.

## Inputs

- `GATEWAY` points to the verified foreground gateway for this platform. Record its SHA-256 and the full Git revision that produced its sources in `SOURCE_COMMIT`. The revision alone cannot verify a binary.
- `BETA` points to the matching official beta.7 archive ending in `.tar.gz`. Keep the original `.tar.gz.sig` and `thehivecomb-release.pub` beside it. Use public files only. The runner checks the pinned baseline digest, key fingerprint and release signature before running either gateway.
- Use Python 3.11 or later. The macOS builder uses Apple developer tools and the exact Homebrew libraries and notices listed in [bundle.py](macos/bundle.py). The Linux builder uses the [Debian 12 validation environment](linux/README.md). Never run the builder on an untrusted executable.

## Build on the target platform

```sh
set -eu
umask 077
: "${GATEWAY:?}" "${BETA:?}" "${SOURCE_COMMIT:?}"
work=$(mktemp -d)
mkdir "$work/runtime"
case "$(uname -sm)" in
  'Darwin arm64') platform=macos-arm64
    python3 -B package/macos/bundle.py "$GATEWAY" "$work/runtime" ;;
  'Linux x86_64') platform=linux-x86_64
    python3 -B package/linux/build.py "$GATEWAY" "$work/runtime" ;;
  *) echo 'Unsupported host' >&2; exit 1 ;;
esac
python3 -IB package/archive.py create "$work/runtime" "$work/blood.tar.gz" \
  --source "$SOURCE_COMMIT" --platform "$platform"
printf 'Review the runtime and record its hash in %s\n' "$work"
```

Set `BLOOD_SHA` to the verified digest for that runtime archive. Use a separate trusted receipt for the outer kit before any recipient extracts it. Adjacent checksum files detect accidental changes and do not authenticate an author.

```sh
python3 -B package/kit.py "$BETA" "$work/blood.tar.gz" "$work/kit.tar.gz" \
  --platform "$platform" --source "$SOURCE_COMMIT" --sha256 "${BLOOD_SHA:?}"
python3 -IB package/archive_test.py
node package/lifecycle/identity.test.mjs
```

## Verify the actual kit

With `KIT_SHA` set to the independent digest, run the rejection checks on disposable copies. Extract a verified kit into an empty directory and run it as a regular user. The example requires the matching Node 26.x and OpenSSH versions listed in the operator guide.

```sh
python3 -IB package/kit_test.py "$work/kit.tar.gz" --sha256 "${KIT_SHA:?}"
mkdir "$work/extracted"
tar -xzf "$work/kit.tar.gz" -C "$work/extracted"
(cd "$work/extracted/Comb-lab" && python3 -IB rehearse.py)
```

The switcher stops its own foreground process, checks a trial process on a free port, selects the other verified runtime and requires an authenticated ping on the original port. If that launch fails, it selects the prior runtime and checks it again. A restored pointer with an occupied port is unhealthy until a retry succeeds.

Rollback changes which executable reads the shared **disposable** state. It keeps the edited procedure, usage rows, settings and revocations. It never restores an old database snapshot or rewrites a user's service configuration. It does not exercise a real service manager, general schema downgrades or the public update channels.

Record both archive hashes, the source revision, the host and whether it was emulated, and the JSON receipt. Keep the private build and results out of release automation.

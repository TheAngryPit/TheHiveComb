# Contributing to TheHiveComb

## Before you start

Building from source requires a current stable [Rust toolchain](https://rustup.rs/), Cargo on your PATH, access to crates.io for the first build and a C compiler. Add the portable engine target once per toolchain.

```sh
rustup target add wasm32-unknown-unknown
```

The packaged CLI runs the embedded WebAssembly module with Node. Users of the built package do not need Cargo.

- Open an issue and agree on the approach with a maintainer before starting a nontrivial change. Use the bug or feature form. Report vulnerabilities privately instead; see [SECURITY.md](SECURITY.md).
- Keep each pull request to one behavior change. Explain what changes for users and why, add or update the closest test, and leave unrelated cleanup for another PR. For a bug fix, put the failing regression test in a commit before the fix when practical.
- Do not add comments to shipped JavaScript or TypeScript. Prefer names, types, and tests that explain the behavior. The [comment check](https://github.com/TheAngryPit/TheHiveComb/blob/main/scripts/no-comments.mjs) documents and enforces the narrow exceptions.

## Build and test

Use Node.js 26 (CI uses 26.15.1). Run these commands from the repository root:

```sh
node --version
npm ci --ignore-scripts
npm run build
npm run lint
npm run check
npm run check:comments
npm run check:plugin
npm run check:package
npm run check:installers
```

For the full suite, run `npm test`. This adds the compiled tests and benchmark tests, including tests that depend on the host environment.

The package checks install the plugin and the built CLI in separate temporary projects. They use the dependencies from `npm ci` and work offline. Run `npm run build` again after changing the CLI.

The installer check replays known failures with disposable Claude Code and Codex configurations. If you change how the installers write or remove files, also run the [full fault sweep](https://github.com/TheAngryPit/TheHiveComb/blob/main/.agents/skills/formal-verification-installers/SKILL.md) and its negative controls.

For pull requests from a `release/` branch in this repository, the host installation workflow also uses a fresh macOS runner per host. The ten-minute timer starts just before checkout, with Node and the host CLI already installed. It includes the source build, launchd startup, host registration and the sample check. The workflow then uninstalls, compares the profile and stops the service. It never signs in or starts a model session. The logs distinguish host-added metadata from the settings the test put there.

From the public checkout, run the portable suite in Bash after building. It uses fixture hosts and does not run the real launchd integration test. Leave the real-host tests disabled.

Use the system temporary directory outside any checkout. The benchmark refuses to start below a repository, host settings or an instruction file such as `AGENTS.md`, since those would influence its results.

```bash
(
  unset THEANGRY_REAL_OPENCLAW THEANGRY_REAL_HERMES
  scratch="$(mktemp -d)"
  trap 'rm -rf -- "$scratch"' EXIT
  mkdir -m 700 "$scratch/home" "$scratch/tmp"
  export HOME="$scratch/home" TMPDIR="$scratch/tmp" TMP="$scratch/tmp" TEMP="$scratch/tmp"
  umask 022
  shopt -s nullglob
  tests=()
  for file in dist/tests/*.test.js; do
    [[ "$file" == dist/tests/autostart.test.js ]] || tests+=("$file")
  done
  if ((${#tests[@]} == 0)); then
    printf '%s\n' 'No compiled portable tests; run npm run build first.' >&2
    exit 1
  fi
  node --test "${tests[@]}"
)
```

## Review and merge

Include the commands you ran, their relevant output, and a linked issue in the pull request. Never paste credentials or private logs. Submit outside contributions from a fork. Once the repository’s fork approval policy is enabled, GitHub holds those workflow runs from outside contributors until an authorized maintainer approves them. Workflow approval is not code review: a maintainer must also approve the pull request before it can merge, and **Can this merge?** must pass. Maintainer PRs are merged by the maintainer. The maintainer uses the ruleset bypass for their own PRs, not for outside contributions.

# When can a shortlist skip scoring?

Blood and Rust both benefit from a simple observation about ties. Suppose 311 skills match one word and the shortlist holds 200. If all the other words together contribute only 120 matches, at most 120 skills can score above one. Positions 200 and 201 must tie. Comb can abstain immediately, keeping the same result and avoiding a full ranking. At 200 extra matches this shortcut no longer holds.

Both native kernels merge sorted lists of skill IDs, rank by matching-term count and then row ID, and abstain if a tie crosses the limit. They use dedicated cursors for two and three terms. The gateway keeps Rust and uses the tie bound and a direct path for one sorted, unique list. The standalone kernels below are research code outside the gateway build.

## Observations

On a shared Mac, 12 alternating pairs per scenario used the same C result consumer. The figures are median nanoseconds per search, including computation and a result hash. They exclude index construction, tokenization, JavaScript/Wasm boundaries, authorization and HTTP.

| Entries and queries | Blood | Rust | Blood faster in pairs |
| --- | ---: | ---: | ---: |
| 311, original 32 | 20.54 | 12.04 | 0/12 |
| 311, new 128 | 63.67 | 55.46 | 0/12 |
| 2,000, original 32 | 34.25 | 26.94 | 0/12 |
| 2,000, new 128 | 259.65 | 256.90 | 3/12 |
| 10,000, original 32 | 90.78 | 114.77 | 12/12 |
| 10,000, new 128 | 1,262.71 | 1,278.18 | 7/12 |
| 240, 81 public V2 requests | 3,157.73 | 2,983.69 | 4/12 |

The 128 new synthetic queries have two to eight terms. The public V2 check uses 80 skills replicated to 240 entries. Only ten requests had two or three matching terms. The 10,000-entry experiment exceeds the 2,000-skill vault limit. Blood won most clearly on one synthetic workload. Rust was faster on the original public V2 run. These small differences can move with system load and compiler versions.

## Run the checks

Build Comb from the repository root with `npm run build` first. The commands below start in `docs/research/blood-shortlist`. They use a temporary directory, the repository's public V2 suite and no model calls. The synthetic timing rows above are historical observations. This reproduction covers the public V2 timings and an independent 10,000-case correctness check for each kernel.

We used macOS, Blood 0.0.22 (`609f4152`, store `97d9c993`), Rust 1.100.1, clang and Python 3. Set `BLOOD` to the absolute path of the compiler. Other systems may need different static-library linker flags.

```sh
(
  set -eu
  work=$(mktemp -d)
  cp -R blood rust oracle.c v2.c pairs.py "$work/"
  node v2.mjs > "$work/v2.h"
  cd "$work/blood"
  "$BLOOD" build select_rows --release --opt 3 --emit staticlib --emit-header ../blood.h -o ../blood.a
  cd ..
  rustc --edition 2021 -C opt-level=3 -C lto -C panic=abort --crate-type staticlib rust/lib.rs -o rust.a
  for side in blood rust; do
    clang -O3 oracle.c "$side.a" -o "$side-test"
    "./$side-test"
    clang -O3 v2.c "$side.a" -o "v2-$side"
  done
  python3 pairs.py
  echo "Build directory $work"
)
```

Expect two lines reporting `10000 randomized cases passed`. The timer checks the ordered output and abstentions for all 81 requests against an independent ranking and Comb's metadata route before timing 2,000 iterations. Each pair must produce identical result hashes. These checks cover finite inputs.

The native interfaces assume trusted, sorted, unique, in-range postings per term. Pass valid offsets and query IDs, exclusive output space for every row and scratch space for at least `2 * rows + 2 * terms_in_query + 1` 64-bit words. Use the supplied drivers with generated inputs only.

## A separate UI question

For a future cockpit, compare a zoomable map of each agent's visible skills with a searchable list. Test whether an operator can find a missing permission and verify its revocation. Measure frame times and memory on the same catalog before choosing a UI runtime. The shortlist timings say nothing about rendering.

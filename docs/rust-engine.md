# Rust routing and Codex delivery

The gateway loads one compiled WebAssembly module. Rust owns vote aggregation,
shortlisting, branch ranking, scoped search scoring and decision expiry. A
routing instance owns its decision cache. TypeScript supplies visible records,
Unicode tokenization and locale ordering, handles filesystem and gateway I/O,
and owns provider calls, consent and host protocols. No subprocess runs per
ranking request.

Source builds require Cargo and the wasm32-unknown-unknown target. The npm
package includes the portable module and, on macOS and Linux, a Codex hook for
the build machine's OS and architecture. A matching installation binds the
binary digest to the generated command and stores a private read-only executable.
Each invocation verifies and runs a temporary hard link to that snapshot.
Uninstall retains changed or multiply linked snapshots for inspection and retry.
A forced termination may leave a temporary link that requires manual inspection. An absent, changed or incompatible
target falls back to the Node script when the installer or integrity check
rejects it. Runtime errors return the standard reminder. Existing installations
keep their trusted command until reinstalled. Inspect the new command before
approving a changed hook. Restoring the previous package and reinstalling its
hook restores Node delivery. No vault conversion is required.

## Reproduce the comparison

Build the previous TypeScript revision in a separate checkout with its locked
dependencies. From this checkout run the following after building.

```sh
node bench/evolution/rust-bench.mjs /path/to/previous/dist
node bench/evolution/rust-hook-bench.mjs
```

The first command compares the 81 public V2 test prompts, checks equivalent
results and reports the median of five warm batches in microseconds per
operation. The shortlist uses 240 synthetic records to exceed the provider
limit. Voting reuses a fixed response and the cache test uses a fixed clock.
The second command uses 30 alternating loopback pairs, a synthetic token and
the generated shell commands. It checks redirects, deadlines, malformed replies,
explicit shortcuts and token permissions. Neither command needs a model key.

| Local measurement on Apple silicon | TypeScript / Node | Rust |
| --- | ---: | ---: |
| Generated hook median, ms | 72.49 | 20.67 |
| Generated hook p95, ms | 77.92 | 61.36 |
| Search, µs | 218.38 | 146.62 |
| Branch ranking, µs | 31.20 | 47.36 |
| Vote, µs | 4.60 | 15.32 |
| Cache write and read, µs | 2.26 | 4.22 |
| Oversized shortlist, µs | 780.43 | 1492.60 |

WebAssembly serialization costs matter for small operations. The hook result
excludes remote inference and model generation. These samples do not predict
end-to-end latency on other machines.

## Context experiment

Two sequential runs used the same 24 public prompts with Apps, plugins and Jev
preload enabled. The first used the previous Node hook and the default Codex
skill budget. The second used the Rust pilot before the final binary integrity
check and a 1,024-token skill budget. Each made 11 expected selections and 13
correct abstentions. Codex totals fell from 511,945 to 384,134 including cached
input once and excluding Jev. Two blind graders scored the answers 4.40 and
4.27 out of five on average across the respective runs. The runs changed more
than one variable and sampled each answer once. They cannot establish quality
equivalence or attribute the difference to Rust.

Separate neutral controls with hooks disabled showed 6,371 fewer input tokens
at the smaller budget on each of two prompts. Code Mode added 156 tokens on
each. Keep the default budget until broader tests establish discovery and
answer quality, including less frequently used plugin skills.

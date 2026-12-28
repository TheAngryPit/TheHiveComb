# Blood owner-vault preview

See [the packaged foreground option](../../docs/blood.md). The lab below is a separate synthetic mode. Without the explicit owner flag the gateway still requires its private fixture marker and refuses remote providers.

## Native Blood gateway lab

The experiment moves the local owner-vault request path into one process. Its reference is TheHiveComb main at `08520810667e0bec15230676347dae2e3919444e`. The existing CLI, packaged gateway, plugin registrations, host hooks and update process stay in place.

For a self-contained, private upgrade and rollback exercise, see the [kit guide](package/KIT.md). [Build and verification instructions](package/README.md) cover macOS arm64 and Linux x86-64. Both use a temporary profile.

## Scope

The binary implements `v2 gateway serve --gateway-dir … --port 0 --json` for a private fixture. It binds to IPv4 loopback. A fixture creates a unique home, a private lab marker, separate harness registrations, a vault below the fixture parent and a disposable SQLite database. The native process receives an empty executable search path. It reads no account credentials. The binary only connects to a loopback provider. All tests in this directory serve synthetic responses there. Do not copy the marker into an existing installation or use the binary with personal data.

| Responsibility | Code |
| --- | --- |
| HTTP admission, dispatch and completion | `main.blood`, `protocol.blood`, `transport.c` |
| Owner-vault permission checks, views and approval state | `access.blood`, `pins.blood` |
| Files, manifests, revisions and partial reads | `vault.blood`, `scan.blood`, `metadata.blood`, `manifest.blood`, `yaml.c`, `posix.c` |
| Catalog, search, Rosetta and shortlist | `classification.blood`, `snapshot.blood`, `search_gateway.blood`, `rosetta.blood`, `branches.blood`, `shortlist.blood` |
| Preload, hints, provider requests and cancellation | `preload*.blood`, `requests.blood`, `decision.blood`, `hint.blood`, `inference.blood`, `provider.blood`, `provider.c` |
| Usage, attribution and SQLite | `receipts.blood`, `delivery_history.blood`, `meter.blood`, `measurement_db.blood`, `async_rank.blood`, `db.blood`, `schema.blood`, `sqlite.blood`, `sqlite.c` |

Blood owns request state, visibility, selection, delivery and the SQL operations. The C boundary handles system calls, HTTP framing, network I/O and bindings to SQLite, ICU, OpenSSL and libyaml. The gateway runs without a Node subprocess or a Wasm scorer. Host adapters and test drivers still run in their own languages. `wire.blood` contains protocol and category data generated from the reference. The check compares it against the reference on every run.

The index stores the number of terms used in scoring and keeps the postings separately. It reads UTF-8 names in place to preserve JavaScript UTF-16 order, including names with supplementary characters. For ASCII files the original bytes already match the reference Latin-1 conversion. Other files retain the conversion before hashing. Each refresh still reads and validates the files and enumerates attachments.

A snapshot may carry forward a derived index only when its ordered inputs are identical. Incomplete scans invalidate all three indexes. Term aliases, categories, invocation flags and the body slice used by Rosetta have separate invalidation rules. The gateway prepares progressive descriptions as candidates appear. Each call filters term and category counts to its own eligible rows, including after a scope change. Only the derived rows carry over. Enrollment and scope remain live. A completed send records delivery. A disconnected request releases pending work. Successful delivery alone does not establish that a model read or applied the instructions.

## Run locally

Start from a clean, built reference. Build its TypeScript, Rust hook and search Wasm with the usual repository command. Use an isolated directory for proof and build products. The tests create and clean up their own synthetic fixtures.

```sh
# From the repository root with its locked dependencies installed
npm run build
cd native/comb-gateway
unset BLOOD_DB
sh build.sh
sh tests/check.sh
sh tests/bench.sh 12
```

- Use Blood 0.0.25, a C compiler and development files for llhttp, curl, OpenSSL, ICU, libyaml and SQLite with the math functions enabled. Both tested compiler archives report store `e480e909`.
- The Apple Silicon build expects Homebrew under `/opt/homebrew`. On Linux the headers and linker libraries must be discoverable through the normal toolchain. The Linux proof uses a separate isolated driver with a prebuilt reference.
- The full macOS suite also needs Node with `node:sqlite` and disposable temp directories, Python 3, the executable reference hook for the current host, and `blood-anything` on PATH for its HTTP record/replay check. The tested Node release is 26.15.1. The HTTP check uses two running applications. It works with the published Blood Anything 0.2.0. That package does not accept Blood 0.0.25 for function builds. For those tests we verified [Blood Anything PR 80](https://github.com/vincentkoc/blood-anything/pull/80) at `57f784a3c0b20c5130cdeeb9153963192d1f6304`. Both tools report 0.2.0. Check `blood-anything doctor --build --language typescript --json` or the Rust equivalent and confirm the compiler recorded in the function gate.
- Set `COMB_BASE` to a clean built copy of the pinned revision if the enclosing checkout differs. `COMB_PLUGIN` may point to a matching installed OpenClaw plugin. Its contents must match the pinned copy byte for byte. Set `COMB_EVIDENCE` to an absolute, private, writable directory outside the sources. The default is `out/proofs`.
- Give the compiler a different store for each workspace. Exporting one fixed `BLOOD_DB` for the whole suite makes the file reader test use the main package. The check and benchmark create unique folders with per-step logs. A completed run has matching `identity.json` and `after.json` and a `result` file containing `pass`. A missing result means the run did not complete successfully. Preserve the environment and compiler versions with the evidence.

For sustained memory and descriptor sampling on macOS, run the following separately from the benchmark. This test invokes `ps` and `lsof` on its own child processes.

```sh
COMB_EVIDENCE="$(mktemp -d "$PWD/out/soak.XXXXXXXX")" node tests/soak.mjs 11 1000
```

For the mixed-view test, the gateway first runs one search. The timed requests alternate agents on the same OpenClaw registration. The sweep distinguishes new groups from those already visited. Run the same command with `--plain` for descriptions without the optional markers. The separate `cross-views.mjs` test compares four overlapping registrations on a shared gateway with fresh gateways. It checks both the provider payload and the procedure returned, including an empty scope.

```sh
COMB_EVIDENCE="$(mktemp -d "$PWD/out/views.XXXXXXXX")" node tests/branch-cost.mjs 2000 6 --sweep
node tests/cross-views.mjs
```

## Verify database compatibility

The normal check covers creation, interrupted upgrades, concurrent opening, expiry, the row cap, recovery after a failed write and a partially uploaded request. Two optional checks provide additional evidence.

```sh
# Use a clean, built COMB_BASE as above.
export COMB_BASE="${COMB_BASE:-$(cd ../.. && pwd)}"
node tests/storage-history.mjs
node tests/storage-idle.mjs --full-interval
```

The historical check needs the history of both `0852081` and `v0.1.0-beta.5`, including the five commits pinned in `tests/storage-history.mjs`. It compiles the original stores at five pinned commits. Each store creates synthetic data. The test reopens it after two native starts and checks the original fields through a final Node write. Versions 6, 7 and 8 also take a path through the original private v9 writer. Versions 1 through 5 have reconstructed fixtures only. The full-interval check takes about ten minutes and makes no HTTP requests during the wait.

- Empty databases and compatible legacy stores upgrade to v8. The gateway rechecks the version inside the write transaction, adds missing attribution fields where supported and preserves complete pilot v9 stores at v9. Missing required columns, conflicting completion identity indexes, future versions and the tested incomplete v9 schemas disable recording. A successful response may still lack a receipt when the journal is unavailable.
- A client may initialize and read rankings before its first write. If a competing writer holds the database during startup, the gateway retries opening or claiming the first write for up to one second. The queue holds at most 200 pending entries in memory with their original timestamps. It sheds optional measurements before older receipts. It never retries an admitted write transaction. A stopped process can lose queued data. On graceful shutdown it drains the same bounded queue. A hard journal failure suspends recording for 60 seconds.
- The first maintenance pass is due 25 ms after the journal opens. A pass removes up to 2,000 rows per eligible table strictly older than 180 days. If fewer than 2,000 expire across the tables, it can also trim up to 2,000 of the oldest `skill_use` rows above one million. The deletes share one transaction. Maintenance gives way to an existing writer and retries on a later pass. A pending batch is due in 25 ms. A quiet journal is checked again after ten minutes. Actual timing includes processing delay.
- Exercise rollback only in a fixture. The interruption check stops its own test process before migration and again after journal writes. The transaction failure check makes the final table reject expiry and checks that all earlier changes roll back.

## Rank a large history

A session keeps one ranking per harness for up to an hour. A new initialization requests a fresh ranking. For more than 10,000 history rows the gateway delegates the read to a Blood task with a separate read-only SQLite connection. It closes that connection before returning the ranking. Calls waiting on the same snapshot share the read. An initialization already in flight stays separate from a later initialization. While the reader is active the main loop can serve other requests.

The gateway rechecks enrollment, access and the vault view when a waiting request resumes. A failed refresh discards the affected ranking and the shared score input. Other active sessions keep their rankings. Disconnecting the last waiter cancels the scan. The transport allows up to 60 seconds for a deferred ranking. These behaviors are exercised at 10,000 and 10,001 rows and with a disposable million-row history.

## Why keep the SQLite library?

Blood owns migrations, SQL operations, the 64-slot statement cache, bindings, attribution and retention. It calls 14 SQLite functions directly. Four small helpers guard file opening and identity, check that the SQL buffer contains one statement, bind text with copy semantics and copy bounded column data before a cursor moves. Two additional functions set and read a cancellation flag shared with the SQLite progress callback on the background reader. These are native calls in the same process.

The expression index on `run_finished` treats absent agent and session IDs consistently. Replacing it with an ordinary column index allows duplicate completion records. A separate `bsqlite` 0.1.0 probe on both Blood 0.0.23 and 0.0.25 could read the fixture but returned `Error.Unsupported` when opening it for writes. Keep the existing index and native SQLite until a replacement passes those cases.

The reference TypeScript process loads the Rust search and decision engine as `comb_engine.wasm`. The native gateway performs that work in Blood. The reference build and parity tests still use the original engine, and Codex still has its own separate hook.

## Exercise the upload boundary

The normal check separates declaring an oversized request before sending any bytes from crossing the limit during a chunked upload. Both must return a complete 413 with `body_too_large`. The original gateway tests also send the whole body at once. The native gateway sends the error immediately and half-closes the write side. Up to 16 rejected connections can finish closing without blocking admission, within the 128-connection limit. Their five-millisecond grace period is a scheduling target. A full queue or a busy listener can shorten it, and synchronous work can delay expiry.

Run the additional pressure probes separately. Each report includes errors, even when only the reference loses the response.

```sh
COMB_EVIDENCE="$(mktemp -d "$PWD/out/uploads.XXXXXXXX")" node tests/upload-race.mjs
COMB_EVIDENCE="$(mktemp -d "$PWD/out/burst.XXXXXXXX")" node tests/bursts.mjs 6
COMB_EVIDENCE="$(mktemp -d "$PWD/out/stagger.XXXXXXXX")" node tests/bursts.mjs 4 --stagger
```

The single-upload probe exits with a failure if either gateway misses an answer. The burst probes require every new gateway answer and all concurrent pings and preloads to succeed. They keep the comparison gateway's refusal counts separate. Set `COMB_ALTERNATE` to a previous lab executable for an incremental burst comparison. An unset value compares against the Node reference.

## What the evidence can establish

The paired runner starts a fresh process for each side, alternates the order, validates returned content, relevant provider request digests and usage, then times the matching operations. `tests/summarize.mjs` refuses an incomplete pair or mismatched proof. It reports pooled p50 and p95 alongside the median of within-pair changes. With at least ten pairs the interval uses 4,096 bootstrap draws of entire pairs. Peak resident memory and process CPU cover the gateway process during the whole scenario. They exclude the client and fixture provider.

The OpenClaw paths invoke the plugin on a test host. The multilingual discovery workload repeats three synthetic requests. The larger catalog runs call MCP directly. Results measure local work and loopback I/O. They cannot establish live provider latency, an improvement in generated answers or a language-wide speedup over Rust.

## Boundaries before deployment

- The marker, owner-vault enrollment, test-root restriction and loopback-only provider are deliberate. Governed mode, public endpoints, installation and the background service lifecycle remain outside the experiment.
- The YAML tests compare complete HTTP results, including errors, for collection keys, aliases, comments, Unicode folding and rendered property collisions. The native timestamp conversion preserves the reference treatment of year, timezone, fraction and calendar overflow. The native parser still enforces bounds on depth, nodes, expansion and layout. It deliberately refuses a cyclic collection key accepted by the reference. Untested syntax may differ.
- Synthetic provider replies exercise both selection modes. Standard mode resolves raw names and translated labels within the effective catalog. Rosetta requires valid choices in each batch. Unrecognized provider picks are redacted to `null` in public signals and receipts even where the reference echoed a name. Tests compare request criteria, result, call count and available usage. The repository tests require no live provider. A separate OpenClaw field test can place an allowlisted relay on loopback for synthetic prompts and descriptions. Timing a recorded decision and timing a live request answer different questions. Report them separately.
- The standalone executable depends on host libraries. The private kit includes the tested non-system libraries and a disposable switcher. Its beta.7 baseline retains its release signature. The candidate and outer kit have no release signature. A live service upgrade, public redistribution, Apple notarization and schema downgrade remain unverified.

## Rollback

The private kit verifies both runtime trees, restores beta.7 and checks data and credentials after the switch. It removes the temporary profile on completion. For standalone tests, end the fixture process and retain the evidence. Nothing selects this gateway as the default. To discard the experiment, use the unmodified checkout of the reference. Keep private proof folders separate from version control. Do not use database cleanup, reinstall a host or restart a live gateway as a rollback step.

## Second generation lab

Build with Blood 0.0.25 and the pinned watch and walk dependencies in
`src/package.lock`. Run `sh tests/check.sh` with a built reference. Set
`COMB_CHECK_WATCH=1` on a host with filesystem notifications to require
the sub-second edit, creation and deletion check.

OpenClaw requests a names-only library for preload selection. Discovery
with descriptions and the default library response stay available. An
older gateway may ignore the projection or reject it with JSON-RPC
invalid params. Only that error triggers a retry without the projection.

Events invalidate a vault on the next request. The one-second refresh
interval remains as a fallback. Unchanged files still require metadata
and open-file checks. The scanner still enumerates resources. To disable
events set `THEHIVECOMB_WATCH=0`. The optional visibility index requires
`THEHIVECOMB_VISIBILITY_BITMAP=1`. It narrows candidates for small allowlists
and retains the final permission check.

Run `node tests/gen2-bench.mjs 311` and repeat with `311 bitmap`.
Set COMB_BINARY to an absolute path for each build. Alternate run order.
The JSON reports loopback time and response bytes per request. Each
request checks the expected names. These results cannot measure model
tokens or agent response quality. To revert the experiment, restore the
previous gateway and plugin together. No database change is required.

Full library reads reuse up to two serialized views per snapshot. Each
lookup recomputes visibility and compares the exact row indices. A
refresh clears both entries. Each entry is limited to 512 KiB of fields.
Larger views use the ordinary serialization path. Run
`node tests/full-pairs.mjs 311 /path/to/original /path/to/candidate`
for interleaved reads. Set COMB_EXTRA_LINES=80 to exercise longer bodies.

### Experimental single-call OpenClaw pre-roll

In an isolated OpenClaw profile, use the matching gateway and plugin with
`hintSource: "gateway"`, `preload: true` and `inlinePreload: true`. The last
option defaults to false. It does not enable hints or grant prompt access.
For a short procedure with a session, agent and run, the hint RPC can
return the selected body, handle, attachment count and a one-use receipt.
The plugin checks the current view again before injecting the procedure.
The existing end-of-run RPC confirms delivery. If that event is lost,
credit can be missing. A receipt does not establish correct application.
Unconfirmed receipts expire after 30 minutes or eviction at 256 entries.
References for long bodies, retries and older gateways can still need
further calls. Jev still runs under the existing selection policy.

Cold scans partition 64–2,000 directory entries into eight ordered ranges.
An incomplete range or overlapping handles trigger a serial scan.
Incremental refresh, resource reads and final access checks still apply.
Run these commands from native/comb-gateway with COMB_BASE set to the
built reference and COMB_BINARY set to the candidate's absolute path.

```sh
node tests/inline.mjs
node tests/compact-plugin.mjs
node tests/parallel-cold.mjs "$PREVIOUS_BINARY" "$COMB_BINARY"
node tests/cold-compare.mjs 311 40 "$PREVIOUS_BINARY" "$COMB_BINARY"
```

The last command times the first names request after a fresh gateway
starts. It does not flush the OS file cache. To roll back the inline path,
remove inlinePreload from the isolated profile and reload the plugin.
Restore the previous binary and plugin together to revert cold scanning.
No vault or schema change is required.

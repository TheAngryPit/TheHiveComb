---
name: verify-comb-benchmark
description: Verify TheHiveComb benchmark CLI replay, local pre-roll simulation, and OpenClaw plugin fixture delivery; use after changes to these benchmark paths.
---

# Verify Comb benchmark

## Launch and doctor

From the repository root use Node 26 or newer. The plugin tests start a disposable loopback gateway; no external service or credentials are needed. Run with native permission for local loopback if sandbox restrictions prevent binding. `node --version` must succeed and the helper checks that the scripts, recorded usage, and the compiled OpenClaw plugin, discovery and Unicode search tests exist. The plugin test needs a current build; if dist is stale, coordinate rebuilding with the checkout owner before proceeding. Each command runs as a separate child process.

## Drive

```sh
node .agents/skills/verify-comb-benchmark/scripts/verify.mjs
```

This runs both historic V1 usage comparisons and a mismatched arm negative control, the pre-roll simulator, and the compiled OpenClaw plugin tests. The feature map gives scope and limitations. A missing file, unexpected exit, failed assertion or timeout fails the run. It also drives the evidence CLI with a synthetic fixture and checks that missing performance evidence prevents eligibility.

## Evidence

The helper saves command arguments, exit status, stdout and stderr in `evidence/latest.json` even on failure. Inspect this file and the actual command exit before claiming success. The recording establishes usage and pairing only; plugin tests use synthetic fixtures; pre-roll is a simulation. None proves a live host session, model quality, or production performance.

## Cleanup

The helper starts only short-lived child processes and makes no fixture directories; it retains the evidence file. The plugin test owns its fixtures and teardown. No shared service is stopped. Confirm the evidence remains after the helper exits.

## Coverage and maintenance

See `features/README.md`. Use pstack-maintain-verification-skill when behavior or setup changes.

## Comparison requirements

Run `npm run build` first, then `npm run bench:verify` with local loopback available. This includes the frozen panel checks, the bounded checker, offline evidence assessment, and dry OpenClaw smoke preview. See [live prerequisites](features/live.md) before adding `--live`. Live mode requires provider access and creates three fresh sessions. Run one verifier per checkout because the local report is overwritten. For timing claims use the seven checks and paired evidence in [the benchmark protocol](../../../bench/evolution/protocol.md).

# Pre-roll simulation

## Sub-features

Simulated editing, ASR and cancellation with local search.

## How to get to it (user POV)

Run `node bench/evolution/preroll.mjs` from the repository root.

## Driving it with subprocess

The helper checks the output schema and safety fields and captures the full result.

## Gotchas

Composition and overlap are simulated estimates; this is not a UI or host measurement.

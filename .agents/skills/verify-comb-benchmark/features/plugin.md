# OpenClaw plugin delivery

## Sub-features

The tests cover native shortcuts, scoped search, German compounds and Portuguese accents. Search returns candidates. Only a separate, authorized load can deliver the body and record usage.

## How to get to it (user POV)

Run `npm run bench:verify` after rebuilding the CLI and the Rust engine.

## Driving it with subprocess

The helper runs `node --test dist/tests/openclaw-plugin.test.js dist/tests/openclaw-discovery.test.js dist/tests/unicode-search.test.js` and captures its output and status.

## Gotchas

These fixtures verify the tool boundary. To measure adoption with hints off, use fresh conversations with both hint and preload disabled. Record discovery, confirmed load and use of an instruction visible only inside the skill separately. Keep the optional live smoke test for the preload path.

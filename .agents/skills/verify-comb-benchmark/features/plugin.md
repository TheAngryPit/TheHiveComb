# OpenClaw plugin delivery

## Sub-features

The optional search map has separate tests for query length, opt-in behavior, invalid maps, stable ordering, partial scans and shortcut preservation. Offline ranking and selection probes do not prove autonomous discovery or task completion.

The tests cover native shortcuts, scoped search, German compounds and Portuguese accents. Search returns candidates. A separately authorized load can deliver the body. With inline pre-roll enabled, a compatible gateway can also return the authorized body and receipt in its selection response. A selection alone never establishes delivery.

## How to get to it (user POV)

Run `npm run bench:verify` after rebuilding the CLI and its Rust modules. For Blood coverage, build the native gateway separately and run its hints fixtures with and without Rosetta.

## Driving it with subprocess

The helper runs `node --test integrations/openclaw/guidance.test.js dist/tests/openclaw-plugin.test.js dist/tests/openclaw-discovery.test.js dist/tests/unicode-search.test.js` and captures its output and status.

## Gotchas

These fixtures verify the tool boundary and registration wording. They cannot establish that a model avoids searches after preloading or skips tools for a self-contained question. To measure adoption with hints off, use fresh conversations with both hint and preload disabled. Record discovery, confirmed load and use of an instruction visible only inside the skill separately. Keep the optional live smoke test for the preload path.

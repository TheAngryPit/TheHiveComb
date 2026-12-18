# OpenClaw plugin delivery

## Sub-features

Existing plugin tests exercise delivery and fallback paths.

## How to get to it (user POV)

Run the compiled test suite for the plugin.

## Driving it with subprocess

The helper runs `node --test dist/tests/openclaw-plugin.test.js` and captures its output and status.

## Gotchas

Fixtures and test doubles are synthetic; this does not prove delivery in a live OpenClaw host. A stale build invalidates the result.

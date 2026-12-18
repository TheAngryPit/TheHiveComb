# Historical usage replay

## Sub-features

Native versus compact and limited versus compact; reject an absent comparison arm.

## How to get to it (user POV)

Use the historical V1 usage recording under `bench/outcomes`.

## Driving it with subprocess

Run the verification helper in the parent skill. It invokes `node bench/outcomes/paired.mjs` for each comparison and checks paired output; a mismatched arm must fail.

## Gotchas

This replay validates recorded usage and pairing, not answer quality or a new live run.

The same helper also invokes `node bench/jev-router/parity.mjs bench/jev-router/runs/v4.test.repeat-20261215.responses.jsonl`. Require all 81 V2 routing decisions, including abstentions. Report stored timings as historical. This checks today's decision rule on recorded probabilities and never calls Jev.

# Evidence assessment

## Sub-features

Paired input validation and performance eligibility assessment.

## How to get to it (user POV)

Run `node bench/evolution/evidence.mjs .agents/skills/verify-comb-benchmark/features/evidence-input.json`.

## Driving it with subprocess

The helper runs the CLI against a synthetic five-pair fixture with missing performance evidence and requires an ineligible verdict.

## Gotchas

The fixture is fabricated and makes no live performance claim. For a real comparison, provide evidence for limiter, tuning, limits, errors, repeatability, relevance and actual work according to the benchmark checklist; an eligibility flag alone does not establish those claims.

---
name: debug-ci-runner-failure
description: "Diagnose CI jobs that fail for reasons outside the code under test: a runner out of disk or memory, network timeouts, rate-limited registries, stale caches or a changed base image. Use when many unrelated jobs or tests fail at once, failures follow one runner pool, or a pipeline breaks with no code change. Not for one test whose own logic is nondeterministic."
license: MIT
---

# Debug CI runner failure

## Steps

1. Collect the failing runs of the last days and group them by runner, image, time and step, not by test name.
2. Read the first error in the raw job log, above the test output: disk full, OOM kill, DNS, HTTP 429, checksum mismatch.
3. Compare the runner image, tool versions and cache keys of a passing run and a failing run.
4. Fix it in the infrastructure: pin the image, clean or resize the disk, add a registry mirror, retry only the network step with backoff.
5. Run the pipeline across several runners and confirm the failures are gone.

## Watch for

- A test name next to the failure is not proof the test is at fault. Check whether other tests failed in the same job.
- Do not skip or quarantine tests to make the pipeline green.

---
name: document-api-endpoint
description: "Write reference documentation for one HTTP endpoint: purpose, authentication, parameters, example requests and responses, and every error it can return. Use when an endpoint exists and consumers need a precise reference."
license: MIT
---

# Document api endpoint

## Steps

1. Read the handler and its validation to learn the real parameters, types and limits.
2. Document method, path, authentication and required permissions.
3. Give a complete request and the real response, copied from a run, not invented.
4. List every error status with the condition that triggers it and how to fix it.
5. Note rate limits, pagination and idempotency behavior.

## Watch for

- Examples that were never executed rot first.
- Document what the code does, and flag where it differs from what was intended.

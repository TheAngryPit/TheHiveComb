---
name: write-openapi-spec
description: "Write or complete an OpenAPI description of an existing HTTP API so that docs, clients and validation can be generated from it. Use when an API has no machine-readable spec or the spec has drifted from the code."
license: MIT
---

# Write openapi spec

## Steps

1. List the routes from the router, not from memory.
2. Describe each operation with parameters, request body, responses and security.
3. Pull shared shapes into components and reference them instead of repeating them.
4. Validate the file with a linter and fix every error.
5. Add a test that fails when the code and the spec disagree.

## Watch for

- Examples must be valid against their own schema.
- Do not mark everything optional to make validation pass.

---
name: design-rest-endpoint
description: "Design a new HTTP API endpoint or resource: URL, methods, request and response shapes, status codes, pagination and errors, consistent with the existing API. Use before building something others will integrate against."
license: MIT
---

# Design rest endpoint

## Steps

1. Name the resource and the operations consumers need, in their words.
2. Check how existing endpoints name things, paginate and report errors, and match them.
3. Define request and response bodies with types, required fields and examples.
4. Choose status codes and one error shape, and say what is idempotent.
5. List what could change later and how versioning would handle it.

## Watch for

- Do not expose database column names by accident.
- Design for list endpoints to grow.

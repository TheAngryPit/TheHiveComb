---
name: check-api-breaking-changes
description: "Compare two versions of an API or library interface and list changes that would break existing consumers. Use when a diff touches a public endpoint, schema or exported function and someone asks whether it is safe to ship."
license: MIT
---

# Check api breaking changes

## Steps

1. Extract the public surface of both versions: routes, fields, types, exported names.
2. Diff them and classify each change as additive, compatible or breaking.
3. Treat removed fields, narrowed types, new required inputs and changed meanings as breaking.
4. For each breaking change, say who is likely to be hit and how to soften it.
5. Recommend the version bump and any deprecation notice needed.

## Watch for

- Adding an enum value can break strict clients.
- A change of behavior with the same signature is still breaking.

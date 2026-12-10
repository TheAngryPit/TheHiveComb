---
name: upgrade-major-dependency
description: "Upgrade a library across a major version: read the migration guide, find every affected call site, and land the change in steps that keep the build green. Use when a dependency bump breaks things or a deprecation deadline is near."
license: MIT
---

# Upgrade major dependency

## Steps

1. Read the upgrade guide and changelog between your version and the target, noting each breaking change.
2. Search the codebase for each removed or changed API and count the call sites.
3. If a compatibility layer exists, upgrade to it first and ship that.
4. Fix call sites mechanically where possible, and run the type checker and tests after each group.
5. Remove the compatibility layer in a follow-up.

## Watch for

- Do not upgrade two major dependencies in one change.
- Transitive dependencies can pin you; check the lockfile diff.

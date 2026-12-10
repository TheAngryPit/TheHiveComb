---
name: manage-env-secrets
description: "Organize configuration and secrets for an application across local, staging and production: what goes in the environment, what goes in a secret store, and how to rotate. Use when keys are committed, shared in chat, or differ between machines."
license: MIT
---

# Manage env secrets

## Steps

1. Inventory every setting and mark each as plain config or secret.
2. Keep plain config in code or checked-in files and secrets in a store injected at run time.
3. Ship an example env file with fake values and the real variable names.
4. If a secret was ever committed, rotate it and treat the old one as public.
5. Document how to rotate each secret without downtime.

## Watch for

- Removing a secret from history does not unleak it.
- Do not log the whole environment.

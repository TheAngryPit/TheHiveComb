---
name: rotate-leaked-credential
description: "Respond to one leaked credential right now: revoke or rotate it, deploy the replacement, check logs for misuse and remove it from history and caches. Use when a key, token or password has just been exposed in a commit, log, screenshot, paste or chat. Not for designing how secrets are stored across environments."
license: MIT
---

# Rotate leaked credential

## Steps

1. Revoke or rotate the credential at the provider before anything else.
2. Deploy the new value everywhere it is used and confirm the services still work.
3. Check the provider's access logs for any use since the leak.
4. Remove it from repository history, CI logs and caches, knowing that copies may already exist.
5. Write down what leaked, when, what was checked and what was found.

## Watch for

- Deleting the commit is not enough. Assume it was copied the moment it was public.
- Check for other secrets in the same file or paste.

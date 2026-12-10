---
name: write-error-messages
description: "Write or rewrite the error and validation messages users see in a product, app or CLI: what happened, why if it helps, and what to do next, in plain words and one consistent voice. Use when users are confused by in-app errors, form validation or command failure output. Not for editing documentation prose."
license: MIT
---

# Write error messages

## Steps

1. Collect the current messages and the situations that trigger each one.
2. For each, write what happened, why when it helps, and what the user can do next.
3. Remove blame, unexplained codes and internal terms.
4. Use one voice and one format across the product.
5. Read them in context, in the real form, screen or terminal.

## Watch for

- Do not reveal internals an attacker could use, such as whether an account exists.
- Keep any error code, but put it after the human sentence, not instead of it.

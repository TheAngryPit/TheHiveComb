---
name: review-pull-request
description: "Review a teammate's pull request for correctness, readability and risk, and leave comments sorted by how much they matter. Use when asked to look over, approve or critique a code change before it merges."
license: MIT
---

# Review pull request

## Steps

1. Read the description and linked issue first so you know what the change is meant to do.
2. Skim the file list to find the core change, then read that file before the supporting ones.
3. Check behavior against the stated intent: edge cases, error paths, and anything the diff removes.
4. Mark each comment as blocking, suggestion or nit, and say why a blocking comment blocks.
5. Finish with a one-paragraph verdict: approve, approve with nits, or request changes.

## Watch for

- Do not rewrite the author's style to match yours.
- A comment without a proposed fix or a question is just noise.

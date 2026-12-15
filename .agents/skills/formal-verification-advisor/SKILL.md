---
name: formal-verification-advisor
description: Check exact TheHiveComb advice across native and vault roots whenever ranking, matching, or deduplication changes.
---

# Exact advice

An explicit shortcut may return only the named skill with the origins containing that revision. Substituting a prefix match could point a user at another procedure.

From the repo root on Node 26 run `npm run build && node .agents/skills/formal-verification-advisor/check.mjs`.
The TypeScript implementation runs directly after compilation. The finite checker enumerates all 64 membership masks over three names in two roots, including the empty library, times two prefixes and three queries. Expect 384 cases. This is exhaustive within this domain, not an unbounded proof. Each matching copy has identical instructions. Different revisions, permissions, malformed names, symlink races, actual host selection and fuzzy quality are outside this bound.

For a failure decode the mask with bits 0–2 for native alpha, alpha-extra and beta, then bits 3–5 for vault in the same order. Reproduce in the CLI with the printed query. Check fixture metadata before changing the oracle. In a disposable build change the equality in dist/src/vault/advisor.js to startsWith. Mask 2 and $alpha must fail because only alpha-extra exists. Rebuild and rerun. Temporary trees are removed in finally.

Sync 8f7056e. Recheck src/vault/advisor.ts (advisor and rankSkills), src/vault/skill-name.ts (shortcutName), src/vault/skills.ts (OwnerVault) and src/cli.ts before advancing the sync commit. Update expected behavior only after confirming an intentional contract change.

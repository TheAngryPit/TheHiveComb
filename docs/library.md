# Choose a skill without activating it

Build with Node 26 and `npm ci --ignore-scripts && npm run build`. Run from the checkout.
Choose directories you trust and are entitled to read. These local commands use your filesystem access, independently of gateway enrollment. They do not change a harness or its hooks.

```sh
vault="$HOME/comb-library"
mkdir -p "$vault"
./bin/thehivecomb advise 'review accessibility' --native-root "$HOME/.agents/skills" --vault-root "$vault"
./bin/thehivecomb advise '$weather' --vault-root "$vault"
./bin/thehivecomb audit --vault-root "$vault" --native-root "$HOME/.agents/skills"
```

Use either root alone or both. Advice returns up to five descriptions. Candidate presence is not confidence. Natural queries respect disable-model-invocation. Exact quoted dollar and slash shortcuts respect user-invocable. Identical instruction hashes share a result. Resources can still differ. Audit lists entries, name collisions and unresolved links without deleting anything. It cannot infer whether a skill is obsolete.

## Add one skill

```sh
./bin/thehivecomb import ./my-skill --vault-root "$vault"
./bin/thehivecomb import skills:vercel-labs/agent-skills --skill vercel-react-best-practices --vault-root "$vault"
./bin/thehivecomb import clawhub:@steipete/weather --vault-root "$vault"
```

These previews do not write. Remote previews only parse the source. Append `--apply` to a command to install into the existing directory. Remote imports require network access and run npx with skills 1.10.1 or clawhub 0.28.0 in a temporary home. Only use trusted packages and sources. A temporary home is not a security sandbox. Check the upstream content first. The destination uses the declared name. No overwrite or automatic update. Choose a separate folder if you want to avoid native discovery. A new folder is not automatically enrolled with the gateway.

Run `node bench/evolution/advisor.mjs` after building to compare local retrieval against the existing search. This experiment measures candidate rank, not task completion, latency or tokens.

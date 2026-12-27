# Does an agent get the procedure in another language?

The fixed panel contains ten task identities in Portuguese, English and German, plus two arithmetic controls in each language. The 227 files are synthetic, in English. Most distractors are templated near-neighbours. This panel is separate from the historical OpenClaw 540-session study.

## Reproduce the gateway comparison

Build the candidate and a separate checkout of the reference (69f066b) with Node 26 and the Rust toolchain. Choose a new private working folder. Run from the candidate repository root.

```sh
WORK=$(mktemp -d)
cp -R bench/rosetta/panel "$WORK/"
(cd "$WORK" && python3 - < "$OLDPWD/bench/rosetta/render.py")
node bench/rosetta/replay.mjs --work "$WORK" --mode old --baseline /path/to/reference/dist
node bench/rosetta/replay.mjs --work "$WORK" --mode off
node bench/rosetta/replay.mjs --work "$WORK" --mode rust
```

The runner uses fresh loopback gateways and separate temporary credentials for Hermes, Codex, Claude Code and OpenClaw. It sends each original request to MCP search, verifies each first result against the complete original file and excludes that result on a second load. The OpenClaw adapter also runs its registered search and load functions against the same gateway with a test registration API. Hints and preload stay off. A run refuses to overwrite a result. Use [the host probe](hosts/README.md) to create the ClawHub copy, then add `--hub` to repeat each command through the OpenClaw adapter on those files.

Two more modes take the same frozen JSON object in `$WORK/indexer/terms.json`, mapping every skill name to its generated terms. Use only terms produced from this exact synthetic panel. The `equal` mode uses the reference with those terms and needs `--baseline`. The `rosetta` mode uses the candidate with the same terms. Replay never calls a model. Only the indexing phase sees the skill names and short descriptions. Keep the tasks and rubrics out of that phase.

## Interpretation

Compare the first candidate and first three separately. Controls are quiet only when there are no results. A forced search says nothing about whether an agent chooses to search. Native listing, initial model input, actual delivery and graded responses require separate evidence. Four enrollments of one gateway are integration coverage, never four independent model samples.

# Gemma 4 E2B evaluation adapter

This is a local benchmark tool for OpenClaw. It is not started by the plugin. Use a disposable working directory, distinct from the project checkout and the user's agent state. Place the MLX checkpoint in a directory named `gemma` there and provide a random, private loopback bearer token in `gemma-key`. Run `gemma.py` with an MLX LM install that supports Gemma 4 and its native tool parser. Configure the isolated provider with the printed loopback address, the same ephemeral token and model ID `gemma-4-e2b-it-4bit`. The process writes counters to `gemma-usage`. Do not reuse the model's token for another service. Stop the process and remove the temporary token and downloaded checkpoint when finished.

The evaluated checkpoint was mlx-community/gemma-4-e2b-it-4bit at revision 238767527555cb75a05732a84dff5d6ba0dd6809. The engine was local. Jev still received synthetic requests and skill descriptions in the separate gateway.

Use `python3 -B -m unittest test_gemma` from this folder to check the protocol without loading the model. By default the adapter preserves generated text, including Markdown fences. A successful tool round trip does not establish that the model will select a valid tool or satisfy a strict output contract.

The optional lexicon is the fixed synthetic benchmark synonym map. It contains no evaluation prompts or expected answers. Set THEHIVECOMB_SEARCH_MAP to its absolute path and enable the adaptive search and Rosetta options only in the isolated benchmark. Never place secrets, local profiles or model weights in this folder.

Opt in with COMB_MODEL_ADAPT=1 and COMB_DELIVERY_BINARY set to the absolute path of a trusted local Blood gateway. The adapter runs the JSON renderer before sending either a streaming or a regular response. Only complete text with a JSON object request or current Comb JSON guidance qualifies. Tool calls, truncated replies, commentary, duplicate keys and invalid JSON are left alone. Local rendering does not change model usage. Report raw and rendered results separately.

## Optional decision recovery in the isolated Gemma adapter

Use a prior paired, independently graded synthetic trial with verified.csv, matching starts and tool receipts. Keep evaluation cases separate. From the repository root, with an absolute gateway path in COMB_DELIVERY_BINARY and a private writable lab directory in LAB:

```sh
python3 -B bench/rosetta/learn_recovery.py "$PREVIOUS_TRIAL" > "$LAB/examples.json"
"$COMB_DELIVERY_BINARY" v2 recovery learn < "$LAB/examples.json" > "$LAB/policy.json"
export COMB_MODEL_ADAPT=1 COMB_RECOVERY_POLICY="$LAB/policy.json"
```

Blood enables each predefined correction after two distinct verified examples. These counts require trusted input. They do not authenticate the provenance of the records. There is no model weight update. A prompt hash is still potentially identifying. Keep examples local. Only the aggregate policy is required for inference.

The adapter can guide a first read and normalize a malformed dispatch to a regular vault_load request. A bare ID must match a single suggested label and have no arguments or advertised tool collision. The text of a suggestion is not trusted proof of origin. The harness must enforce permissions on every read. Keep this in the synthetic lab pending trusted suggestion metadata, negative controls and independent evaluation. Clearing COMB_RECOVERY_POLICY disables recovery. Original skills are unchanged.


## Persistent OpenClaw checks

For an isolated Gemma profile, the plugin recognizes a limited set of self-contained questions before requesting discovery. It computes unambiguous letter counts and word or letter extractions locally. The adapter repeats that short value at the end of the current user turn when opted in. The model still generates the answer. No tool is invoked by that instruction, no tool permissions change and the default path leaves the generated text intact. Treat results as assisted performance. Keep free-form neutral questions and mixed requests as separate controls.

The JSON renderer accepts a single OpenClaw sender envelope after the optional timestamp for the current preloaded request. It uses the envelope only for formatting. In the Gemma JSON-only path the fallback selector receives the current request without the prior assistant reply. This can reduce context for follow-ups. The model still receives conversation history.

Measure gateway startup, response time and load pacing separately. Check tool and provider requests even when the model answers correctly. Preserve failed attempts. Include previous-turn content in token counts. Keep the synthetic synonym map separate from private installations.

In the isolated lab, COMB_VERIFY_COUNTS=1 together with COMB_MODEL_ADAPT=1 enables a separate answer check. It only changes completed numeric replies to a narrow grammar of quoted single-word letter counts. It recomputes the positions from the request and checks the plugin calculation. Report count_fixed separately from formatting and from raw accuracy. Do not use the presence of this marker as authority for any action.

To measure independent cases in a persistent OpenClaw session, an isolated batch profile may set compactHistory and independentTasks to true with allowModelRequest. Only the outgoing request changes. Do not enable independentTasks in a conversational profile. It can hide earlier procedures needed by follow-up questions. Regular chat defaults to retaining earlier context. The COMB_HINT_ADMISSION=1 plugin process option queues pre-roll and fallback calls within the hook deadline without increasing gateway limits. Measure latency including this wait. Remove both options and the environment switches to revert the experimental behavior.

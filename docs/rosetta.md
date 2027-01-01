# Multilingual skill discovery

A user can ask for a procedure in a different language from the one its author used. The original file remains the authority. The [first Rosetta Stone essay](https://gist.github.com/TheAngryPit/40e53eddc0a269bbbcbde50ceb945738) describes the language problem. [Part II](https://gist.github.com/TheAngryPit/8a1db4ea3bd46da08876fa6adfc23d3e) asks whether finding the procedure changes what the agent does.

## Trial in an isolated gateway

Set `THEHIVECOMB_ROSETTA=1` for the gateway process and its index command. The default stays off. The gateway indexes names, descriptions, headings and usage sections in the first 8 KiB of each skill, with limited offline vocabulary for Portuguese, English and German. It rebuilds the in-memory index on demand after a vault revision or term change. Only skills visible to the caller and eligible for automatic use contribute to matching. Explicit loads still check the original scope.

For broader vocabulary use the existing indexing command. First review the preview for a trusted vault. This example uses the existing Claude CLI provider. Applying it can incur provider charges and sends eligible skill names and short descriptions. Search itself makes no translation request.

```sh
export THEHIVECOMB_ROSETTA=1
./bin/thehivecomb v2 gateway index --gateway-dir "$GATEWAY_DIR" --vault-root "$VAULT_ROOT" --json
```

After reviewing the preview, repeat with `--apply`. The default batch is eight skills. Each batch includes two checks. A rejected batch contributes no terms. The next approved run processes missing and changed revisions. Repeating an unchanged complete run requires zero model calls. Online enrichment never starts silently on a gateway refresh.

English, European Portuguese and German are the default targets. To experiment with other targets, set the same `THEHIVECOMB_ROSETTA_LOCALES=ja,fr,sw` on both processes. This accepts up to four additional language tags beside English. Each combination has a private store. Coverage in any specific language depends on the generated terms and word boundaries.

## What reaches the agent

The vault can hold more skills than the client can describe in a prompt. Listing a name, sending its description, returning the procedure and applying each required step are different events. Verify them separately. An activation receipt alone cannot establish that the answer was correct.

The OpenClaw plugin and MCP clients share the gateway’s search index. Progressive preload gives up to three in-scope matches more description space. For libraries over 200 entries, enable the shortlist option as well. An eligible multilingual candidate can then reach Jev even if English keywords miss. Generated phrases never become instructions or grant access.

Set `THEHIVECOMB_ROSETTA_FAST=1` **only in an isolated pilot** to test a shorter list before the Jev request. It also requires Rosetta and progressive preload. With shortlist enabled, strong evidence can reduce the list. Weak evidence widens it. A tie at the boundary stays together. The multilingual extension declines a group beyond the 64-entry safety bound or a combined list above the provider limit. Jev still applies both existing confidence thresholds. A complete, definitive rejection can avoid a second selection pass. A partial shortlist is insufficient for this shortcut. Standalone arithmetic can skip selection. Arithmetic embedded in another task still goes through discovery.

A separate, optional local path requires an exact descriptive request and an operator-approved, complete bundle revision in a private `rosetta-advisory.json` in the gateway directory. Without an explicit approval, this path is inactive. Even with approval, the gateway checks current visibility, identity and the revision again before returning content. Matching names alone cannot authorize a load.

| Client | Pilot behavior |
| --- | --- |
| OpenClaw | The plugin requests selection, checks the current agent view, then resolves the handle. Longer procedures stay accessible through an explicit reference. |
| Codex | The user must trust the prompt hook and opt in to preload with `--codex`. An untrusted hook cannot establish an automatic delivery result. |
| Claude Code | The existing hook supplies advice about preserving actors, order, conditions and recipients. The modern MCP endpoint returns an empty general resource listing. Skill companions stay behind the skill manifest and scoped reads. |
| Hermes | The standard installer keeps native discovery. A separate experimental first-turn CLI adapter can supply matching local reference text. The host can still require `skill_view` and owns its usage statistics. |

### Hermes pilot limits

The adapter in [integrations/hermes](../integrations/hermes/) is an opt-in trial for one preapproved synthetic message. It compares the SHA-256 digest of the exact first message to `THEHIVECOMB_HERMES_TRIAL_SHA256` before reading the catalog or calling the gateway. A different character, missing digest or different turn skips the adapter. Ordinary Hermes and MCP behavior remains available. The approval lasts for this process and also applies to the same first message in a new chat in that process. The gateway must already have an enrolled Hermes client. In a separate CLI profile, the adapter requires `THEHIVECOMB_HERMES_PRELOAD=1`, `THEHIVECOMB_HERMES_MODE=rosetta`, a loopback `THEHIVECOMB_GATEWAY_URL` ending in `/mcp`, and `THEHIVECOMB_TOKEN_FILE` pointing to an owner-only file. Requests can send the first message and eligible metadata to the configured router. For a local-only session leave the adapter off. The pilot only considers short, single-line prose. It skips common privacy requests, code-like syntax and references to Jev, TypeSafe or credentials. Wording alone cannot guarantee privacy. Keep secrets and sensitive content out of the pilot. Check the host model’s own connection separately.

Manual-only skills, disabled entries, uncertain aliases, unsupported platforms and delegated or automated turns defer to the host. The adapter sends eligible names and SHA-256 digests of the local `SKILL.md` files to the loopback gateway. A first-turn preload needs both names and digests. The gateway skips selection when this evidence is missing or malformed. It excludes any procedure with a different name or digest. Hermes checks eligibility again and compares the entire returned procedure with the local file. A file that changes during selection cannot be delivered by the adapter. The final lookup runs Hermes’s own permission and revocation checks. Hermes can refresh its published revocation list in the background when a Hub lock exists. The additional scan reads at most 256 KiB per visible file and 4 MiB of skill text in total, apart from Hermes's own catalog reads. Large or uncertain inputs fall back to native behavior. A preloaded reference does not execute templates, install dependencies, declare a tool call or grant permission to act. A native load may still follow. The adapter depends on installed Hermes catalog helpers and should be rechecked after upgrading Hermes.

### Try the adapter with the sample

This is an isolated CLI test for Hermes 1.1.1. It is optional. [Start a new Hermes trial](hermes.md) with `export THEHIVECOMB_ROSETTA=1` **before** starting the gateway in step 2. Finish step 4, then exit Hermes and keep the same shell. Continue only with a new test profile and the single public sample. The next commands set this profile’s external skill folders to the sample vault. Never use them to replace your regular configuration. Hermes and the gateway will read the same file.

Check that `BUNDLE` points to the verified release and `hermes config path` still shows the trial. The local plugin runs code with your account’s privileges. Review the two files before enabling it. This example requires Python 3.

```sh
ADAPTER="$HERMES_HOME/plugins/thehivecomb"
mkdir -p "$HERMES_HOME/plugins" &&
mkdir "$ADAPTER" &&
cp "$BUNDLE/integrations/hermes/__init__.py" "$BUNDLE/integrations/hermes/plugin.yaml" "$ADAPTER/" &&
"$HERMES_BIN" config set skills.external_dirs "$(python3 -c 'import json,sys; print(json.dumps([sys.argv[1]]))' "$VAULT_ROOT")" &&
"$HERMES_BIN" plugins enable thehivecomb &&
"$HERMES_BIN" plugins show thehivecomb
```

Check for an enabled `thehivecomb` at version `0.1.0-beta.9`. Stop on any error. The adapter needs a private file containing just the trial’s MCP token. Create it inside this temporary profile without printing it or evaluating the environment file.

```sh
export THEHIVECOMB_TOKEN_FILE="$HERMES_HOME/comb-trial.token"
python3 - <<'PY'
import os, re
from pathlib import Path
lines = (Path(os.environ["HERMES_HOME"]) / ".env").read_text()
tokens = re.findall(r"^MCP_THEANGRY_SKILLS_API_KEY=([a-f0-9]{64})$", lines, re.M)
if len(tokens) != 1:
    raise SystemExit("Expected one trial enrollment")
fd = os.open(os.environ["THEHIVECOMB_TOKEN_FILE"], os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
with os.fdopen(fd, "w") as out:
    out.write(tokens[0])
PY
```

Only continue if you want to send the test request and eligible metadata to TypeSafe. The following step enables paid routing in the trial. Set `KEY_FILE` to an absolute path to your existing private TypeSafe key file, owned by you and readable only by you. Do not paste the key into the command.

```sh
"$COMB" v2 gateway preload --gateway-dir "$GATEWAY_DIR" --json \
  --action set --key-file "$KEY_FILE" --progressive --shortlist
"$COMB" v2 gateway preload --gateway-dir "$GATEWAY_DIR" --json --action show
```

Check `preload_configured`. Read the sample below before running the command. This approves that exact message for a potentially paid selection call on the first turn. Use a disposable profile with synthetic data only. Do not compute approval from arbitrary incoming messages or save it as a global setting.

```sh
sample='Turn these meeting notes into actions. Mina will send the budget by Friday. Someone needs to book a room.'
approved=$(printf '%s' "$sample" | python3 -c 'import hashlib,sys; print(hashlib.sha256(sys.stdin.buffer.read()).hexdigest())')
THEHIVECOMB_HERMES_TRIAL_SHA256="$approved" \
THEHIVECOMB_HERMES_PRELOAD=1 THEHIVECOMB_HERMES_MODE=rosetta \
  THEHIVECOMB_GATEWAY_URL="http://127.0.0.1:$PORT/mcp" "$HERMES_BIN"
```

Paste the exact text between the single quotes as the first message. A reworded request is a useful negative control in a second chat. Check the trial’s local `preload.jsonl` for the decision. A positive decision alone does not prove that the adapter accepted the text or the model followed it. Check the heading and both action items as well. If you cannot observe the delivery, report it as unknown.

Exit the session. Disable the plugin and preload **in this trial only**. The plugin and the extra token file remain inside the disposable profile. [Finish the trial cleanup](hermes.md#5-undo-the-trial) to revoke both copies of the token. Delete the trial files after review.

```sh
"$HERMES_BIN" plugins disable thehivecomb
"$COMB" v2 gateway preload --gateway-dir "$GATEWAY_DIR" --json --action off
unset THEHIVECOMB_TOKEN_FILE THEHIVECOMB_ROSETTA sample approved
```

## When the pilot can skip Jev

To try selective delivery, enable progressive preload and set all three switches in the isolated gateway **and** in the process that builds its index.

```sh
export THEHIVECOMB_ROSETTA=1
export THEHIVECOMB_ROSETTA_FAST=1
export THEHIVECOMB_ROSETTA_SELECTIVE=1
```

This combination uses a separate terms file with the marker `selective-v1`. Build that index after reviewing the normal preview above. Switching back preserves the earlier terms. For the Hermes adapter also set `THEHIVECOMB_HERMES_SELECTIVE=1` in the disposable client if you want the local receipt and guidance about actors and order.

Review each informational procedure separately. The following command reads the existing index and the complete procedure revision. It makes no provider request and grants no permissions.

```sh
./bin/thehivecomb v2 gateway index --gateway-dir "$GATEWAY_DIR" \
  --vault-root "$VAULT_ROOT" --skill "$SKILL_NAME" --json
```

By default this previews the automatic skills in the full vault. For a registered client add `--harness-id "$HARNESS_ID"`. If the client also supplies an agent view, include its exact filter, for example `--view-json '{"only":["returns","shipping"]}'`. The two filters intersect. A missing registration, mismatched vault or hidden target blocks a scoped preview. A differing client view will produce a different digest whenever it changes the visible automatic rows.

After reviewing the procedure, its companions and the visible index, an operator can add the returned `revision` to `hashes` and the `selective_index` to `selectiveIndices` in the owner-only file `rosetta-advisory.json` in the gateway directory. The file uses JSON version 1 and mode `0600`. Preserve existing approvals when editing it. The two arrays authorize sets independently. Every eligible procedure in the approved set can match in any approved view containing it. A revision in `hashes` alone already permits the older exact-description route. The selective pilot also accepts a short request for next steps if the situation matches the full reviewed description. Terms and translations help rank candidates. They cannot substitute for that description. Paraphrases and cross-language requests stay on the normal selection path. Keep persistent modes and consequential actions out of these sets.

The gateway considers local delivery for a narrow range of requests for procedural advice in English, Portuguese and German. It requires distinctive evidence from the visible index and rejects close rivals. It rereads both approvals together before returning a local match. Native shortcuts and execution permissions remain with the host. A close match, unsupported phrasing, unclear intent or missing approval leaves selection to the existing route. An index or permission change detected during delivery cancels that delivery.

After a shortlist miss or a rejected fit, the pilot can ask the four existing Jev questions about the request before sending the catalog. A quiet decision stops there. For other eligible requests it can group the same questions with both candidate orders. A partial response cannot authorize a hint. The original thresholds still apply. The model may still call tools after receiving a procedure. Count those calls and the Jev requests separately.

## Reverting a pilot

Restore the previous client configuration and binary together. Remove only the experimental Hermes registration from the test profile. Restore the original values of `THEHIVECOMB_ROSETTA`, `THEHIVECOMB_ROSETTA_FAST`, `THEHIVECOMB_ROSETTA_SELECTIVE`, `THEHIVECOMB_HERMES_SELECTIVE` and `THEHIVECOMB_ROSETTA_LOCALES`, then restart the isolated gateway. Remove only the approvals introduced by this pilot, preserving any later edits. Revoke test enrollments. Check a native shortcut and a denied read. Keep the vault, native installations, previous terms store and any later user changes intact.

The [replay protocol](https://github.com/TheAngryPit/TheHiveComb/blob/v0.1.0-beta.7/bench/rosetta/README.md) measures retrieval with a separate fixed panel. It cannot establish the outcome of a live conversation.

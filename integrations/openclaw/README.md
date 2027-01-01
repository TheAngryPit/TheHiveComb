![TheHiveComb — Bloody Beta](https://raw.githubusercontent.com/TheAngryPit/TheHiveComb/b8c2750731dd60e0703819edc0058ebda984caf5/docs/brand/bloody-banner.jpg)

# TheHiveComb for OpenClaw

**Your agent can know where to find a skill without carrying the entire catalogue into every conversation.** TheHiveComb gives OpenClaw a searchable local vault. Keep your usual shortcuts and choose which agents can see each skill.

Try asking, “Turn these meeting notes into actions.” With the sample vault connected, look for a load of `meeting-checklist`. Then check the answer. Did the agent keep the named owners and leave unassigned work unassigned?

**Public beta for Apple silicon and [Linux x86_64 preview](https://github.com/TheAngryPit/TheHiveComb/blob/main/docs/linux.md).** ClawHub installs the plugin. You also need the [local gateway](https://github.com/TheAngryPit/TheHiveComb/blob/main/docs/install.md). The free MIT gateway also works with Codex, Claude Code and [Hermes](https://github.com/TheAngryPit/TheHiveComb/blob/main/docs/hermes.md). Only OpenClaw needs this plugin. [Install the plugin](#clawhub-beta) · [Send feedback](#help-test-the-beta)

## What your agent can do

| Tool | Does |
|---|---|
| `vault_search` | finds skills in the vault by a short task description |
| `vault_load` | returns a skill's body and file list, by `handle` or `name` |
| `vault_read` | reads a file a loaded skill lists, by resource handle |
| `vault_usage` | which vault skills are used most, from OpenClaw's own skill memory |

Direct delivery requires [conversation access](https://github.com/TheAngryPit/TheHiveComb/blob/main/docs/install.md#openclaw) and permission to modify prompts. When OpenClaw passes a current request starting with `/name`, `/skill name` or `$name`, the plugin loads the named skill directly from the local gateway. This works with hints off. The complete instructions and resource handles enter the host prompt, so the host model can see them and large skills consume context. Manual-only skills require an explicit user or manual trigger and an authoritative current message. If the host omits that field, only a single-line shortcut from a user or manual trigger with empty history can load a model-visible skill. An explicit empty message never falls back to history. Agent restrictions and disabled skills still apply.

OpenClaw keeps its own control commands. When the host command detector identifies `/status` as a command, the plugin skips vault lookup and hints for it. If the detector is unavailable, the plugin retains its existing shortcut behavior. For a vault skill with the same name, use `$status`. OpenClaw can intercept `/skill status` before the plugin receives it.

The plugin ships one router skill, [`skill-vault`](skills/skill-vault/SKILL.md), and short tool guidance. With hints off, the agent decides whether to search. The router and the search tool ask it to check for team instructions before work, even a short draft or first step, when no native skill fits. The agent can still skip the search. Search matches words, so a query in a different language can miss the right skill. Check `vault_search`, `vault_load` and the answer separately.

**An agent skill allowlist also limits vault access.** Listing only `skill-vault` allows the router but can leave the agent with zero visible vault skills. Each intended skill must also be on the effective list and in the gateway scope. [Check both filters](#which-skills-each-agent-sees) before you conclude that the vault is empty.

## Install

Choose one route. If you already use the source installer, skip to [Local installation](#local-installation). Both routes register the plugin as `theangry-skills`. Installing both copies causes an ID conflict.

[Install it yourself](https://github.com/TheAngryPit/TheHiveComb/blob/main/docs/install.md) · [Give these steps to an agent](https://github.com/TheAngryPit/TheHiveComb/blob/main/docs/install-agent.md)

### ClawHub beta

Use a fresh default OpenClaw profile on your Mac. First [build the gateway, start it and create the sample vault](https://github.com/TheAngryPit/TheHiveComb/blob/main/docs/install.md#1-get-the-code-and-build) using steps 1, 2 and 4. Skip the optional provider key and the local plugin installer. Keep the same terminal in the checkout. Set `OPENCLAW_BIN=$(command -v openclaw)` and keep the test profile’s OpenClaw Gateway stopped until configuration is complete. Leave the Comb gateway running.

Review the plugin before accepting its declared conversation-read capability. The hook can read messages and change the prompt if granted access. The commands keep hints off. Loaded content can still reach your host model. Use non-sensitive examples.

Follow the [ClawHub install guide](https://github.com/TheAngryPit/TheHiveComb/blob/main/docs/clawhub.md#first-install-on-macos) for the published version. Return here for enrollment only after verifying the publisher, version, ClawPack hash and disabled state. If you already have an enrollment, preserve it and follow the [upgrade instructions](#upgrade-an-existing-installation).

Run once. This grants access to the selected vault and saves the token in a private file. Save the enrollment ID for removal. If setup stops, check the existing enrollment with `./bin/thehivecomb v2 gateway list --gateway-dir "$GATEWAY_DIR" --json` before retrying.

```sh
(
  set -eu
  : "${GATEWAY_DIR:?}" "${VAULT_ROOT:?}" "${PORT:?}"
  token_file="$GATEWAY_DIR/openclaw-beta.token"
  test ! -e "$token_file"
  ./bin/thehivecomb v2 gateway enroll --host openclaw --vault-root "$VAULT_ROOT" --gateway-dir "$GATEWAY_DIR" --json |
    node -e '
      const fs = require("node:fs");
      const result = JSON.parse(fs.readFileSync(0, "utf8"));
      if (result.status !== "ok" || !result.token) process.exit(1);
      console.log("Save this enrollment ID for removal:", result.harness_id);
      fs.writeFileSync(process.argv[1], result.token + "\n", {flag:"wx",mode:0o600});
    ' "$token_file"
)
```

If enrollment succeeded, run the configuration below. If interrupted after saving the token, repeat only this block in the same terminal with the original vault and gateway. If the token is missing, revoke the saved ID before restarting enrollment.

```sh
(
  set -eu
  : "${GATEWAY_DIR:?}" "${VAULT_ROOT:?}" "${PORT:?}"
  token_file="$GATEWAY_DIR/openclaw-beta.token"
  test -s "$token_file"
  config=plugins.entries.theangry-skills.config
  openclaw config set "$config.hint" false --strict-json
  openclaw config set "$config.gatewayUrl" "http://127.0.0.1:$PORT/mcp"
  openclaw config set "$config.tokenFile" "$token_file"
  openclaw config set "$config.vaultRoot" "$VAULT_ROOT"
  openclaw plugins enable theangry-skills
  openclaw config get "$config.hint"
)
```

Confirm the last line is `false`. Start the test profile’s OpenClaw Gateway following [the gateway checks](https://github.com/TheAngryPit/TheHiveComb/blob/main/docs/install.md#openclaw), skipping the local install commands. In a fresh session ask “Load meeting-checklist from the vault.” Look for a successful `vault_load`. Then try a meeting summary in your usual words. Tell us if the checklist improved the result.

### Remove the ClawHub plugin

To disconnect this route, run `openclaw plugins uninstall theangry-skills` and confirm removal. Replace `ENROLLMENT_ID` below with the saved ID. Revoke only this enrollment and move the corresponding `openclaw-beta.token` in your gateway folder to Trash. Restart OpenClaw when idle. [Stop the service](https://github.com/TheAngryPit/TheHiveComb/blob/main/docs/install.md#stop-the-local-service) only if no other host uses it.

```sh
./bin/thehivecomb v2 gateway revoke --harness-id ENROLLMENT_ID --gateway-dir "$GATEWAY_DIR" --json
```

### Local installation

Use the [OpenClaw section of the macOS install guide](https://github.com/TheAngryPit/TheHiveComb/blob/main/docs/install.md#openclaw), after completing its earlier gateway and vault steps. The guide covers the default OpenClaw profile and checks both gateways. It starts TheHiveComb on loopback; the installer writes the plugin’s `gatewayUrl` as `http://127.0.0.1:4791/mcp` by default, or uses the port you set in the guide.

The local installer links a copy of this plugin and accepts its declared conversation-read capability. Review the plugin before installing it: that capability lets its `before_prompt_build` hook read your message for shortcuts and optional hints. The installer configures the MCP endpoint (`gatewayUrl`), the path to the harness token file (`tokenFile`), and the vault folder (`vaultRoot`). The token file is private (mode `0600`); the token itself is not put in the plugin config. The plugin rereads the file on each call.

## Upgrade an existing installation

For a ClawHub installation, [update through ClawHub](https://github.com/TheAngryPit/TheHiveComb/blob/main/docs/clawhub.md#update-a-clawhub-copy). A pinned version can report that it is up to date even when a newer version is available. Check the installed version and preserve the original enrollment.

Starting with the beta.5 gateway, startup updates an unmodified local copy linked by the Comb installer. Check the startup result, then restart OpenClaw when idle. Use the new gateway’s `plugin-rollback` command to preview recovery and add `--apply` to restore the previous plugin. Uninstalling revokes its enrollment. Do not mix the two channels. See the [gateway update guide](https://github.com/TheAngryPit/TheHiveComb/blob/main/docs/upgrade.md) for upgrade and rollback steps.

Upgrade the local Comb gateway first, then the plugin. Keep the same enrollment and vault. Review the [permissions and provider settings](https://github.com/TheAngryPit/TheHiveComb/blob/main/docs/install.md#choose-vault-only-or-add-hints) before enabling automatic selection. Use the same installation channel as before. Restart only when the affected services are idle.

With suggestions enabled, Jev can recommend a skill or a short list. The plugin checks names against the agent’s visible library and writes the suggestion locally. A quiet decision adds nothing. Use HTTPS for a remote gateway. Plain HTTP is restricted to loopback, and redirects are refused.

[Preload](https://github.com/TheAngryPit/TheHiveComb/blob/main/docs/install.md#optional-skill-preload-off-by-default) is optional. It requires hints, a gateway that supports selection without delivery and a hint source of `auto` or `gateway`. The plugin loads a selected skill through the authorized vault tool and includes up to 8,000 characters. With an older gateway it falls back to suggestions. Only connect a trusted gateway and review skills before putting them in the vault. Their instructions can reach the model.

## Hint configuration

The vault tools work without a hint model or a TypeSafe key. For a new install, TheHiveComb writes `plugins.entries.theangry-skills.config.hint` as `false` before enabling the plugin. Existing installations are left alone. If you link the plugin yourself, set this field to `false` for vault access only. Leaving the field unset enables hints.

With hints enabled, `plugins.entries.theangry-skills.config.hintSource` chooses the decision provider:

| Value | Who decides |
| --- | --- |
| `gateway` | The local TheHiveComb gateway alone. Use the guide’s optional TypeSafe setup. |
| `native` | OpenClaw’s decision model alone. It uses OpenClaw’s configured provider and does not fall back to TypeSafe. |
| `auto` (plugin default) | OpenClaw’s decision model first, then the TheHiveComb gateway if the native path is unavailable or fails. |

A model call can receive prompt text, part of the previous assistant reply, skill names and descriptions, and excerpts from shortlisted skills. This can happen even when the hook gives no hint, and calls may count toward the chosen provider’s usage. Vault files stay local as a collection; anything an agent loads or reads into context can reach the host’s model provider independently of hints.

Only a turn a person started is judged. A turn whose input came from another session or a subagent (OpenClaw's `inputProvenance` kind `inter_session`), from an OpenClaw handoff (`internal_system`), or from a scheduled or other automated trigger asks no model. It is recorded as `quiet` with the reason `not_a_person` and the trigger `agent`, `system` or OpenClaw's own. A voice request through Talk is a person's turn on every path: native Talk on macOS arrives with the trigger `user`, a direct embedded consult arrives with no trigger, and Talk in the browser arrives as an `internal_system` handoff from the `openclaw_agent_consult` tool. All three are judged like any other request. A skill loaded on a machine turn can still settle an open hint from an earlier person's turn.

The hint can name one skill, suggest up to three to check, or stay quiet. A hint is not a load. An optional OpenAI-compatible prediction model on the gateway can check Jev’s shortlist; when it participates, a single-skill hint requires agreement. The gateway limits a harness to four gateway hints at once and 60 starts per minute; `hint_busy` leaves the turn running without a gateway hint.

For troubleshooting, you can set `plugins.entries.theangry-skills.config.hintLog` to an absolute path for a JSON-lines log of outcomes such as `hint`, `search`, `quiet`, `skipped`, or `off`, without the message text. Keep that file private: it can include skill names. The gateway records decisions and observed follow-through per agent without storing the message in its usage store. The [prompt check in the install guide](https://github.com/TheAngryPit/TheHiveComb/blob/main/docs/install.md#check-the-prompt-path) shows the stats command for the gateway-hint setup.

## Which skills each agent sees

The plugin filters vault search, tool loads, hints and `vault_usage` using these rules.

- A disabled entry in `skills.entries` excludes the skill.
- The agent’s own `skills` list takes precedence over `agents.defaults.skills`. Without either list, the plugin applies no agent allowlist.
- A vault skill with `disable-model-invocation: true` requires an explicit user shortcut.

If a complete search returns `total_skills: 0` with an allowlist active, `next` reminds you to check that list and the gateway scope. This describes the current view without revealing whether other skills exist. An empty candidate list with a positive total means no visible skill matched the query.

The plugin reads OpenClaw's current config on each call. It sends that agent's view to the gateway under
`_meta["theangryskills/view"]`. The gateway applies the view on top of the harness's scope (`v2 gateway scope`). A view can only
take skills away, and one the gateway cannot read shows nothing. Skill requirements (binaries, env) are not checked.

To inspect the per-agent skill lists, use `v2 gateway assign` from the checkout and setup terminal used in the install guide:

```sh
./bin/thehivecomb v2 gateway assign --json --gateway-dir "$GATEWAY_DIR" --harness openclaw --vault-root "$VAULT_ROOT" --openclaw-bin "$OPENCLAW_BIN" --action show
```

The same command accepts `give`, `take`, `inherit`, and `undo` as actions. For example, on a host with fictional agents `agent-alpha` and `agent-beta`, you could take `meeting-checklist` from the first and give it to the second. Use your actual agent IDs and skill names with `--agent` and `--skill`. `assign` changes the list through OpenClaw’s own `config set` and `config unset`, not by editing `openclaw.json` directly.

- **`show`.** For each agent, it shows where its skills come from (its own list, `agents.defaults.skills`, or every skill), how many it
  sees (OpenClaw's and the vault's), how many vault skills are among them, and how many description characters the usable OpenClaw
  skills put in its prompt.
- **Previews.** `give`, `take` and `inherit` preview the change, with the before and after counts and characters, and change nothing
  until `--apply`. A `give` or `take` that would not change what the agent sees writes nothing, and a name neither OpenClaw nor the
  vault has is refused.
- **An agent with no list of its own.** OpenClaw's own list replaces the default instead of adding to it. So giving or taking one skill
  from such an agent writes the whole set it sees today, OpenClaw's skills and the vault's, changed by that skill. From then on it does
  not pick up new skills until `inherit` puts it back on the default.
- **Undo.** Each change is written first to `assignments/openclaw.jsonl` in the gateway folder. `undo` puts the previous list back, one
  change at a time, and refuses if the list was changed some other way since, or if the agent was removed. Undo without `--agent`
  stops at the newest change it cannot undo; pass `--agent <id>` to reach another agent's changes. A line cut short by a crash is
  skipped.
- **Refused writes.** OpenClaw refuses a config write that leaves the file under half its size. This only happens when the list is most
  of the file, so in practice only with a small test config, and it can refuse an `undo` of a `take` the same way. The command
  reports OpenClaw's own message, and nothing changes. OpenClaw keeps the refused file next to its config as `openclaw.json.rejected.*`.

## How use is recorded

Each successful `vault_load` calls `api.runtime.skills.recordUsed` for `<vaultRoot>/<folder>/SKILL.md` from inside the tool's
`execute`, so OpenClaw counts it under the vault skill's name and attributes it to the running agent. A native read of that file adds
to the same row. The source is `workspace`, and the path marks a vault skill. Without `vaultRoot` (a remote gateway) the path is the
stand-in `/theangryskills-vault/<folder>/SKILL.md`. The call works from a native plugin tool. An external MCP server or a hook runs
outside the tool call that carries the recorder. A recording failure never fails the load.

On OpenClaw 2026.11.10 the use shows up in three places.

- **`vault_usage`.** Ask the agent which skills you use most. It reads OpenClaw's counts for every skill the gateway shows this
  harness. The answer leaves out skills outside the vault, and skills since removed or renamed.
- **Metrics.** With the bundled `diagnostics-prometheus` plugin and `diagnostics.enabled` on, `/api/diagnostics/prometheus` has
  `openclaw_skill_used_total{skill="to-tickets",...}`. `diagnostics-otel` exports the same event.
- **Run hooks.** `agent_end` lists the skill in `event.skillsUsed`, which Skill Workshop's background review receives.

We found no built-in "most used skills" screen in this version for skills OpenClaw did not write. The Skill Workshop ranks the skills
it learned. Only the Gateway saves skill use, so a headless `openclaw agent exec` turn counts nothing.

## What OpenClaw installs itself

When OpenClaw installs a skill into an agent's workspace, from ClawHub or from a folder, the skill stays where OpenClaw put it. OpenClaw
keeps its lock, its updates and its checks. The manager does not move the skill into the vault. It sees the install in two ways.

- **The workspaces.** The fleet reads `workspace` (the default agent) and `workspace-<agent>` in OpenClaw's state folder
  (`OPENCLAW_STATE_DIR`, else `~/.openclaw`). For each skill it reads ClawHub's `.clawhub/lock.json`, the skill's
  `.clawhub/origin.json`, or a folder install's `.openclaw/source-origin.json`. It records the slug, version and install time. When the vault
  has a skill with the same name, it compares the two SKILL.md files: the same text, an older one (written before the vault's, so
  most likely a revision the vault has moved past), or a variant (written after it, or a ClawHub install, which keeps its own
  versions). The vault keeps no history, so older and variant are told apart by when each file was last written. Every install shows up this way, including one made with `openclaw skills install` in a
  terminal. A workspace configured somewhere else is not read.
- **`skill_changed`.** When an install, update or removal goes through the Gateway, the plugin sends the action, source, skill name,
  version, content hash and owning agents to the gateway, which keeps them for 180 days. That covers ClawHub installs from the Control
  UI or the `skills.install` method, and skills the Workshop writes. The CLI's `openclaw skills install` loads no plugins, so it raises
  no event. A library import stages the skill in a temporary folder that no agent owns, so the plugin does not send it.
- **`after_tool_call`.** When an agent reads a skill's instructions through OpenClaw's own `skills_read` and the read succeeds, the plugin sends the
  skill's name to the gateway. If the vault has a skill by that name, the gateway records it as a native read, and a pending hint
  counts it the same as a `vault_load`. Reading a companion file (`relativePath`) is not reported. Nothing else about the call is sent.

## When something is wrong

- **Token file missing, unreadable, or refused:** The tool error tells you which check failed. Don’t print or share the token. Check that the installer’s `tokenFile` still points at the private file it created. Follow the removal instructions for your installation route before reconnecting.
- **TheHiveComb gateway unreachable:** Return to [step 2 of the guide](https://github.com/TheAngryPit/TheHiveComb/blob/main/docs/install.md#2-start-the-local-thehivecomb-gateway) and use the same gateway folder and port as the install. Check `"listening":true`.
- **OpenClaw Gateway reachable but vault tools unavailable:** Check that the plugin is enabled and follow the guide’s fresh-session `vault_search` check. For `not_found`, check the vault path and the agent’s allowlist.

## Help test the beta

Anyone can join. [Share your test](https://github.com/TheAngryPit/TheHiveComb/issues/new?template=tester.yml) even if setup failed. Did the right agent load the right skill? Did it help? [Issues](https://github.com/TheAngryPit/TheHiveComb/issues/new/choose) and [pull requests](https://github.com/TheAngryPit/TheHiveComb/blob/main/CONTRIBUTING.md) are welcome. Keep prompts, paths, keys, logs and vault contents private. [Report vulnerabilities privately](https://github.com/TheAngryPit/TheHiveComb/blob/main/SECURITY.md).

## License

```text
MIT License

Copyright (c) 2026 TheAngryPit

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and
associated documentation files (the "Software"), to deal in the Software without restriction, including
without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the
following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial
portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT
LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO
EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER
IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE
USE OR OTHER DEALINGS IN THE SOFTWARE.

```

### Experimental JSON response delivery

A local operator can opt in by setting `COMB_MODEL_ADAPT=1` and `COMB_DELIVERY_BINARY` to the absolute path of a compatible Blood gateway executable before starting OpenClaw. For an explicitly JSON-only request with a complete inline procedure and no companion resources, the plugin may remove a single enclosing Markdown fence from a final channel reply. It matches the agent session and run, sends the bounded text to `v2 delivery json`, and uses the returned content only when the gateway validates it and its bytes match the original fenced object. The procedure and values are unchanged. Missing correlation, invalid JSON, duplicate keys, attachments, other output, process failures and timeouts leave the reply unchanged. This channel delivery hook does not change the stored transcript and does not run on `openclaw agent --local` output. It does not evaluate whether an answer is correct.

### Different skills on a shared registration

The development CLI supports [individual agent selections](../../docs/onboarding.md#give-openclaw-agents-different-selections). OpenClaw supplies the ID. The gateway intersects the registration scope, agent folders and native view. The first selection excludes all unconfigured agents. Use independent credentials for separate trust boundaries.

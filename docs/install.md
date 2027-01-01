# Install TheHiveComb on macOS

For the Blood preview use the [signed disk image](upgrade.md#verify-a-signed-archive) on Apple silicon. We tested macOS 15.3.1, 26.7.3 and 27.3.1. Verify the file before opening it. Copy the entire thehivecomb folder to a new versioned location and eject the image. Leave the previous folder intact for recovery. See [the gateway selection guide](blood.md).

Use Terminal in your logged-in macOS desktop session, as yourself and without sudo. The steps start one local service and connect one host. Start with vault access alone, or opt in to an external decision provider for automatic hints. Check the result at each step before moving on.

The MCP server and plugin use the ID `theangry-skills`, the router skill is `theangry-skills-router`, the default gateway folder is `~/.theangryskills/gateway`, and JSON replies use `theangryskills.*`. These are TheHiveComb components.

If you already maintain skills, [check your existing folders](onboarding.md) before choosing a vault. The preview runs without starting a service.

## Choose how to install

| If you use… | First step | What to expect |
| --- | --- | --- |
| OpenClaw with ClawHub | [Build](#1-get-the-code-and-build), [start the gateway](#2-start-the-local-thehivecomb-gateway) and [choose a vault](#4-choose-a-vault), then follow the [plugin guide](clawhub.md). | ClawHub supplies the plugin. The gateway runs on your Mac. |
| OpenClaw without ClawHub | Follow steps 1, 2 and 4, then [install from your checkout](#openclaw). | You manage the installed plugin locally. |
| Hermes | [Try the isolated sample](hermes.md) or [connect a vault](#hermes-vault-only). | MCP tools and a router skill. The standard setup adds no prompt hook. |
| Claude Code or Codex | Build once, then [preview setup](#fast-path-one-command). | Choose one host or connect both. |

For a first test, skip the optional provider setup. Try the sample vault before granting access to your own files. If you prefer to delegate, send your agent the [installation checklist](install-agent.md).

### Use a prebuilt gateway

On Apple silicon, run `brew install theangrypit/tap/thehivecomb`. From the same terminal run `export PATH="$(brew --prefix node@26)/bin:$PATH"` and `cd "$(brew --prefix theangrypit/tap/thehivecomb)/libexec"`. This uses the stable Homebrew path. For a [signed archive](upgrade.md#verify-a-signed-archive), verify it first, extract it, install Node 26.15.1 or a newer 26.x patch and enter the extracted `thehivecomb` directory.

Check `./bin/thehivecomb --version` for `0.1.0-beta.9` and install the host you plan to use. Skip the build. Go to [the quick setup](#fast-path-one-command) for Codex or Claude Code, [the sample profile](hermes.md) for Hermes or [start the gateway](#2-start-the-local-thehivecomb-gateway) for OpenClaw. For a ClawHub copy use [the plugin guide](clawhub.md) after choosing a vault.

## Before you start

- Use a Mac with Git, [Node.js 26](https://nodejs.org/en/download) (CI uses 26.15.1), npm and access to the npm registry. In the terminal you’ll install from, run:

  ```sh
  git --version
  node -v
  node -p 'process.execPath'
  npm -v
  ```

  Check that Git and npm print a version, Node prints `v26.15.1` or a newer 26.x version and the path points to the Node you intend to use. If macOS prompts for Apple’s Command Line Tools when you run Git, finish installing them before continuing. After switching Node versions, open a fresh terminal and recheck.

  For an existing service, check the Node path in its launch agent. After updating that runtime, restart the gateway when idle. A new terminal alone leaves the old process running.

  The installer package from nodejs.org asks for an administrator password. Without one, unpack the official tarball into `~/.local` instead (use `darwin-x64` on an Intel Mac) and put `~/.local/bin` on your PATH. The block below checks the download against `SHASUMS256.txt` from the same nodejs.org folder before it unpacks anything:

  ```sh
  cd "$(mktemp -d)" &&
  curl -fsSLO https://nodejs.org/dist/v26.15.1/node-v26.15.1-darwin-arm64.tar.gz &&
  curl -fsSL https://nodejs.org/dist/v26.15.1/SHASUMS256.txt | grep ' node-v26.15.1-darwin-arm64.tar.gz$' | shasum -a 256 -c - &&
  mkdir -p "$HOME/.local" &&
  tar -xz -C "$HOME/.local" --strip-components=1 -f node-v26.15.1-darwin-arm64.tar.gz &&
  echo 'export PATH="$HOME/.local/bin:$PATH"' >> "$HOME/.zshrc"
  ```

  The `shasum` line must print `OK`; if it does not, stop and download again.

  Open a fresh terminal and repeat the checks above.
- Install at least one host: Claude Code, Codex, OpenClaw, or Hermes. The `command -v` in that host’s install block must resolve to an absolute executable path, not an alias. Sign in or configure a model in your host before the live prompt test; that’s separate from registering the local vault.

## Fast path: one command

After [building the checkout](#1-get-the-code-and-build), use these commands for Claude Code and Codex. Read the preview before running the second command.

```sh
./bin/thehivecomb init --dry-run
./bin/thehivecomb init
```

The preview makes no changes. An existing host or listener can show as `unverified` because the preview skips the live connection check. If you already have a vault, pass `--vault-root <dir>` to both commands. Use `--hosts claude` or `--hosts codex` to connect only one, and `--json` for a machine-readable report.

The second command starts a login service through launchd, or a background process if launchd refuses. It makes a sample vault if needed, checks that the gateway can load a skill and connects the hosts it finds. A repeat run checks each existing connection. Look for a named skill on the **Check** line, then [verify a load in the host](#verify-a-vault-load). If a connection fails, read the reason before running the suggested recovery command. Use `./bin/thehivecomb` for the command name if you haven’t put it on your PATH.

For [OpenClaw](#openclaw) and [Hermes](#hermes-vault-only), `init` only shows the install command. Follow the manual steps below to connect them.

## Choose vault only or add hints

- **Vault only:** Skip step 3. On a fresh gateway, Claude Code and Codex can use the vault without a TypeSafe key; their installed hooks don’t call TypeSafe without hint configuration. You don’t need to trust the Codex hook for vault access. TheHiveComb turns off hints when it sets up a new OpenClaw plugin. Check the setting on older or manually linked copies. The standard Hermes installer gives vault access. Its [optional adapter](rosetta.md#hermes-pilot-limits) is separate.
- **Gateway hints (optional):** Use step 3 with your own [TypeSafe](https://typesafe.ai/) API key. The vault stays on your Mac, but Jev can receive prompt text, previous-turn context passed by OpenClaw, and descriptions or excerpts of candidate skills. Calls may count toward your TypeSafe usage even when the hook gives no hint. Use a sample vault and non-sensitive prompts. OpenClaw can use its own decision model instead of Jev; see the [plugin reference](../integrations/openclaw/README.md#hint-configuration) for that option.

In either mode, your host’s model provider may receive anything the agent loads into context.

## 1. Get the code and build

Building from source requires a current stable [Rust toolchain](https://rustup.rs/), Cargo on your PATH, access to crates.io for the first build and a C compiler. Add the portable engine target once per toolchain.

```sh
rustup target add wasm32-unknown-unknown
```

The packaged CLI runs the embedded WebAssembly module with Node. Users of the built package do not need Cargo.

Build the beta.9 release tag below. For other installation routes, see the [ClawHub steps](clawhub.md) or [Linux guide](linux.md).

```sh
git clone --branch v0.1.0-beta.9 https://github.com/TheAngryPit/TheHiveComb.git &&
cd TheHiveComb &&
npm ci --ignore-scripts && npm run build
```

The build must exit successfully. Run the rest from the checkout and keep it in place: the login service runs the built CLI from this folder.

The guide runs the CLI as `./bin/thehivecomb`. To have `thehivecomb` on your PATH as well, run `npm link` in the checkout.

## 2. Start the local TheHiveComb gateway

```sh
export GATEWAY_DIR="$HOME/.theangryskills/gateway"
PORT=${PORT:-4791}
./bin/thehivecomb v2 gateway autostart --gateway-dir "$GATEWAY_DIR" --port "$PORT" --json --apply
```

Autostart registers the login service with launchd and starts it on `127.0.0.1`. Continue only on exit 0 with `"status":"ok"` and `"listening":true`. If the gateway never starts listening, autostart exits non-zero; use the `log` path in the response to diagnose the startup failure. The login job can still be registered. If the reason is `launchctl_bootstrap_failed`, launchd refused the job and nothing ran, so there is no log: the reply carries `launchctl_exit` and `launchctl_stderr` (see [Troubleshooting](#troubleshooting)) and a `next` with the `serve_command` to run in a terminal meanwhile. If the port is in use, set `PORT` to a free port, rerun autostart and keep that value for step 5. This guide assumes a first install, not a move to a new port after connecting a host.

## 3. Set and test the TypeSafe key

Skip this step for vault-only access or if you’ll use OpenClaw’s own decision model instead. To enable the gateway hint, run this separately after the gateway is listening:

```sh
./scripts/set-typesafe-key.sh
```

At the prompt, paste the key and press Return. The characters stay hidden. The helper saves the key in a mode `0600` file in the gateway folder, not in shell history. It registers the file and calls TypeSafe directly with a made-up meeting note. A final line such as `TypeSafe test hint: hint` (or `search` or `quiet`) means Jev answered. If the test fails, fix the key or connectivity and rerun the helper before testing hints. Local host registration does not require the key, and this test does not check the local gateway or the host. It may count toward your TypeSafe usage.

## 4. Choose a vault

A vault is a folder with one subfolder per skill. Each subfolder has a `SKILL.md`. To try the install without your own skills, make a small sample vault:

```sh
VAULT_ROOT=$(mktemp -d "$HOME/theangryskills-demo-vault.XXXXXX")
mkdir -p "$VAULT_ROOT/meeting-checklist" "$VAULT_ROOT/unit-converter"
cat > "$VAULT_ROOT/meeting-checklist/SKILL.md" <<'SKILL'
---
name: meeting-checklist
description: Turn meeting notes into a checklist of action items with owners.
---
List each action as a checkbox, with its owner if known. Do not invent owners.
SKILL
cat > "$VAULT_ROOT/unit-converter/SKILL.md" <<'SKILL'
---
name: unit-converter
description: Convert measurements between metric and US units.
---
Show the converted value and its unit.
SKILL
```

If you already have a vault, set `VAULT_ROOT` to its absolute path instead. Use a separate folder, not any host’s installed skills folder. The host installer sets the vault it can read; it does not copy or move your skills. Automatic hints need at least two skills visible to the host.

### Share a vault with Git

Keep just the skill folders and their resources in a shared Git repository. Each member clones or pulls that repository into a local folder and sets `VAULT_ROOT` to the absolute path of their checkout before running step 5. When someone changes a skill, teammates pull that change into their own checkout. Review what the repository and its history contain before sharing it.

Keep `GATEWAY_DIR`, gateway databases, host configuration, harness tokens, and provider keys outside the shared repository. Each member starts their own local gateway and connects their own host. Git shares the skill files, not a running gateway or anyone’s credentials.

## 5. Connect a host

Pick one or more sections. Keep using the same terminal for the folder and port variables. Each install makes user-level changes only for the chosen host. Check that the installer reports `"status":"ok"` before opening a new session.

### Claude Code

```sh
./bin/thehivecomb v2 gateway install --target claude --claude-bin "$(command -v claude)" --gateway-dir "$GATEWAY_DIR" --vault-root "$VAULT_ROOT" --port "$PORT" --json --apply
claude mcp list
```

This registers the user-level HTTP MCP server `theangry-skills` and adds a router skill and a prompt hook. The hook asks the local gateway for a hint. Look for `theangry-skills` to show as connected. If the installer answers `"status":"degraded"` with `"mcp_status":"✘ Failed to connect"`, the install is in place but the gateway is not running: do what its `next` says (rerun step 2, or run its `serve_command` in a terminal), then check `claude mcp list` again. Then [verify a skill load](#verify-a-vault-load) in a fresh Claude Code session.

Uninstall:

```sh
./bin/thehivecomb v2 gateway uninstall --target claude --claude-bin "$(command -v claude)" --gateway-dir "$GATEWAY_DIR" --json
```

### Codex

```sh
./bin/thehivecomb v2 gateway install --target codex --codex-bin "$(command -v codex)" --gateway-dir "$GATEWAY_DIR" --vault-root "$VAULT_ROOT" --port "$PORT" --json --apply
```

This adds the `theangry-skills` MCP server to Codex’s `config.toml`, installs the `theangry-skills-router` skill, and appends one `UserPromptSubmit` hook to `hooks.json` in your Codex home. It creates `hooks.json` if needed and leaves your other hooks in order.

If you opted in to gateway hints, open `/hooks` in Codex and find the new `UserPromptSubmit` hook. On macOS and Linux, the command checks the packaged Rust executable against the SHA-256 digest in the command. Review the executable path and digest as well as the `codex-hint-…mjs` fallback under `GATEWAY_DIR/installs`. If the executable is missing, replaced, or cannot be verified with `/usr/bin/openssl`, the hook runs the Node script. Reinstall and review the new command to adopt a rebuilt executable. Review the command and mark that hook as trusted. The installer does not grant trust for you. In a fresh session, use `/mcp` to check that the `theangry-skills` tools are available, then [verify a skill load](#verify-a-vault-load).

Uninstall removes the hook entry it added only if it is unchanged and unambiguous. It leaves your other hooks alone. Check `kept` even if the command reports `"status":"ok"`. If an edited or duplicated hook was left behind, review it in `/hooks` before treating the uninstall as complete.

```sh
./bin/thehivecomb v2 gateway uninstall --target codex --codex-bin "$(command -v codex)" --gateway-dir "$GATEWAY_DIR" --json
```

### OpenClaw

**Choose one installation path.** For ClawHub, complete steps 1, 2 and 4, then follow the separate [ClawHub beta setup](clawhub.md). Do not also run the local installer below: both copies use the same plugin ID. Keep an existing local installation on its current path. For removal, follow [Remove the ClawHub plugin](../integrations/openclaw/README.md#remove-the-clawhub-plugin), including revoking its enrollment; the local uninstall command below does not remove that installation.

Run this on the Mac that runs your OpenClaw Gateway. If you haven’t set one up, follow [OpenClaw’s Getting Started guide](https://docs.openclaw.ai/start/getting-started). To get a local Gateway running without signing in to a model provider, run one command; add a provider later:

```sh
openclaw onboard --non-interactive --accept-risk --mode local --auth-choice skip --install-daemon
```

The commands here assume the default local OpenClaw profile and config in the same terminal, without custom state or config overrides. Don’t use them against a different profile by accident.

Restart **OpenClaw’s** Gateway (not the TheHiveComb gateway) and verify that it answers RPC before installing the plugin:

```sh
OPENCLAW_BIN=$(command -v openclaw) &&
"$OPENCLAW_BIN" gateway restart &&
"$OPENCLAW_BIN" gateway status --require-rpc
```

Continue only if the status check exits 0 and its output shows `Read check: ok`. Registration of a service alone is not proof that it is reachable. If the check fails, resolve the OpenClaw Gateway startup issue and rerun the status check.

The installer copies and links a local plugin, sets its gateway URL and vault path, and points it at a private token file. It accepts the local plugin’s conversation-read capability, which the hint hook uses to read prompts when enabled. Review the [plugin files](../integrations/openclaw/) before applying the install. New installations start with hints off. Wait for a successful restart before sending prompts.

```sh
./bin/thehivecomb v2 gateway install --target openclaw --openclaw-bin "$OPENCLAW_BIN" --gateway-dir "$GATEWAY_DIR" --vault-root "$VAULT_ROOT" --port "$PORT" --json --apply
```

For **vault only**, look for `"hint": false` in the install result. You can also check it at any time.

```sh
"$OPENCLAW_BIN" config get plugins.entries.theangry-skills.config.hint --json
```

The expected result is `false`. An older or manually linked plugin with this setting missing can use OpenClaw’s decision model. To turn off hints on that installation, run the following command and restart the OpenClaw Gateway as shown below.

```sh
"$OPENCLAW_BIN" config set plugins.entries.theangry-skills.config.hint false --strict-json
```

**OpenClaw shortcut access.** Seeing the four tools confirms registration only. On OpenClaw versions that gate conversation hooks, the plugin needs approved conversation access for direct shortcut delivery. This lets the plugin read conversation context. Leave access unchanged for tools alone. To opt in on this profile after checking the hint setting above, run

```sh
"$OPENCLAW_BIN" config set plugins.entries.theangry-skills.hooks.allowConversationAccess true --strict-json
```

An explicit prompt modification denial still applies. To revoke the grant, set the same key to `false`. Check with a fresh request for a known skill. A catalog entry alone does not establish that the model received its instructions.

To **enable the TypeSafe gateway hint** after step 3 succeeds, run both commands below. This lets the gateway send prompt text, previous-turn context and skill metadata to TypeSafe. Calls can count toward your usage even when there is no suggestion.

```sh
"$OPENCLAW_BIN" config set plugins.entries.theangry-skills.config.hintSource gateway &&
"$OPENCLAW_BIN" config set plugins.entries.theangry-skills.config.hint true --strict-json
```

To use **OpenClaw’s decision model only**, use `native` instead of `gateway` in that block, keeping `hint` set to `true`. This path skips the TypeSafe key and the gateway-hint prompt test.

Restart and verify the OpenClaw Gateway after installation or any hint change.

```sh
"$OPENCLAW_BIN" gateway restart &&
"$OPENCLAW_BIN" gateway status --require-rpc
```

The final status check verifies the OpenClaw Gateway is reachable again, not that the plugin works. In a fresh OpenClaw session, ask the agent to call `vault_search` for a known skill in your chosen vault (`meeting-checklist` in the sample) and confirm it returns a match. If you use an agent skill allowlist, include `skill-vault` and the vault skills you want this agent to see. Allow at least two vault skills for the hint test. Use a separate fresh session for the prompt check.

For the **local installer path**, uninstall, then restart OpenClaw to unload the plugin from the running Gateway:

```sh
./bin/thehivecomb v2 gateway uninstall --target openclaw --openclaw-bin "$OPENCLAW_BIN" --gateway-dir "$GATEWAY_DIR" --json &&
"$OPENCLAW_BIN" gateway restart &&
"$OPENCLAW_BIN" gateway status --require-rpc
```

### Hermes (vault only)

For a first test, [try a fresh Hermes profile](hermes.md). The commands here use the default profile. For a different profile set `HERMES_HOME`, verify `hermes config path` and add `--hermes-home "$HERMES_HOME"` to both install and uninstall. Preview the install by omitting `--apply`. Uninstall revokes access immediately. The [first-turn experiment](rosetta.md#hermes-pilot-limits) is separate.

```sh
./bin/thehivecomb v2 gateway install --target hermes --hermes-bin "$(command -v hermes)" --gateway-dir "$GATEWAY_DIR" --vault-root "$VAULT_ROOT" --port "$PORT" --json --apply &&
hermes mcp test theangry-skills
```

This registers an HTTP MCP connection and adds the router skill, without a prompt hook. Open a new Hermes session or use `/reload-mcp` in an existing one, then verify a load as described below.

Uninstall:

```sh
./bin/thehivecomb v2 gateway uninstall --target hermes --hermes-bin "$(command -v hermes)" --gateway-dir "$GATEWAY_DIR" --json
```

### Verify a vault load

In a fresh session, ask the agent to find and load `meeting-checklist` from TheHiveComb, or name a known skill in your own vault. Look for a successful MCP `load` (Claude Code, Codex or Hermes) or `vault_load` (OpenClaw) returning the named skill. This works without hints and verifies access, not automatic selection.

### Check the prompt path

This check is for Claude Code, Codex, or OpenClaw with the **TypeSafe gateway hint** enabled. Verify these four states separately:

1. **Host connected.** Verify the Claude Code, Codex or OpenClaw connection as described above. An installer’s `"status":"ok"` alone proves registration, not that a prompt reached the gateway.
2. **Prompt hook reached the gateway.** Before prompting, choose the host you’re about to test (`claude`, `codex` or `openclaw`) and record its current prompt decisions:

   ```sh
   HINT_HOST=codex
   ./bin/thehivecomb v2 gateway hint --gateway-dir "$GATEWAY_DIR" --json --action stats --host "$HINT_HOST" --trigger user --days 1
   ```

   In a fresh host session, with no other prompts running on that host, send:

   > Use the action-checklist format: capture each owner and due date from these notes. Alex will book the room by Tuesday. Jo will send the agenda by Thursday.

   Run the same stats command again. An increase in `decisions` shows the prompt hook reached the gateway and it recorded a decision. No increase is inconclusive: a hook can run without recording a decision, for example if the gateway cannot get a model answer. If Claude Code or Codex shows hook execution for the turn, check for the installed `UserPromptSubmit` hook there; that shows local execution, not a server decision. In Codex, check hook trust first.
3. **Server chose a skill.** Compare `actions` before and after (an absent counter is zero). An increase in `hint` means the server recommended a skill; `search` means it suggested a search, sometimes with a shortlist; `quiet` means it gave no hint. These counters do not identify which skill the server recommended or prove that the agent used it.
4. **Agent loaded the skill.** In the turn’s tool activity, look for a successful `load` from the `theangry-skills` MCP server (Claude Code or Codex) or `vault_load` (OpenClaw) returning `meeting-checklist`. The hint may not appear in the chat reply, and a checklist alone is not evidence that the vault was used. For your own vault, use a prompt that fits one of its skills and look for the matching load.

### Measure what happened after a hint

This read-only report counts OpenClaw turns marked `user`. Change `--host` to `claude` or `codex` to check that host separately.

```sh
./bin/thehivecomb v2 gateway hint --gateway-dir "$GATEWAY_DIR" --json --action stats --host openclaw --trigger user --days 4
```

| Question | Count or calculation |
| --- | --- |
| How often did the agent get a search suggestion? | `actions.search / decisions` |
| How often did the suggested skill itself load? | `outcomes.followed / actions.hint` |
| How much activity is covered? | `observed_ms` is the elapsed time between the first and last matching decisions. `with_agent` counts those with a recorded agent. |

An absent counter is zero. A zero denominator means there is no rate to report. `skipped` counts turns without a decision and is excluded from both rates. The window you requested can be longer than the activity it contains.

Beta.5 credits the most recent unmatched hint for a delivered vault load within 15 minutes. The skill and revision must match, along with the host, enrollment, agent, session and recipient. A native read or a different skill does not settle the hint. A credited load cannot establish that the agent followed the instructions or completed the task.

The optional decision measurement preview can omit requests to a separately configured predictor and loads from hosts without decisions in the reporting window. Use provider records for billing.

## Optional: skill preload (off by default)

With gateway hints on, you can let the gateway put a skill's SKILL.md in the prompt itself when Jev is sure that one skill is made for the request (p_fit and p_pick both at least 0.7), so the agent has it before its turn. It is off until you set it, for Claude Code and OpenClaw by default:

```sh
./bin/thehivecomb v2 gateway preload --gateway-dir "$GATEWAY_DIR" --json --action set --key-file "$GATEWAY_DIR/typesafe.key"
./bin/thehivecomb v2 gateway preload --gateway-dir "$GATEWAY_DIR" --json --action off
```

Gateway hints and preload are configured separately. Setting preload does not enable the gateway hint used when preload abstains or is unavailable. Follow [step 3](#3-set-and-test-the-typesafe-key) to opt in to gateway hints as well, then check both settings:

```sh
./bin/thehivecomb v2 gateway hint --gateway-dir "$GATEWAY_DIR" --json --action show
./bin/thehivecomb v2 gateway preload --gateway-dir "$GATEWAY_DIR" --json --action show
```

Look for `hint_configured` and `preload_configured` respectively. A configuration check does not prove that the provider answered or that a skill reached the agent. The key setup test and a fresh host session check those separately.

For Codex, add `--codex` to the set command and install the updated Comb prompt hook. Review that hook in `/hooks` and check that it is enabled. Codex can retain a trusted hash for a disabled hook. This opts Codex clients on this gateway into sending up to 4,000 characters of each request and visible skill descriptions to the provider. Existing hooks do not request preload. To roll back, repeat the set command with your other flags and omit `--codex`. Native skill links bypass the hook. A confident rejection or an already delivered skill leaves the prompt alone.

Each turn it sends the request and the descriptions of the skills the host may see to TypeSafe, one extra call, before the usual hint. A TypeSafe error, a timeout or an unsure answer leaves the hint exactly as it is without preload. SKILL.md is cut at 8,000 characters. For OpenClaw, use matching gateway and plugin versions. Enable hints first and keep `hintSource` on `auto` or `gateway`. Then run `openclaw config set plugins.entries.theangry-skills.config.preload true --strict-json` and restart the host when idle. Repeat with `false` to turn off preloading. The plugin checks visibility and asks the vault to authorize the load. Older gateways fall back to suggestions.

For more than 200 visible skills, preload skips the request by default. To allow one request using only matching metadata, see [large-library shortlisting](large-preload.md).

To check automatic activation, submit a fresh, non-sensitive request in a new Codex thread. Look for a new row in the gateway's `preload.jsonl` matching the harness and the SHA-256 of the trimmed request (up to 4,000 characters). A `no` row records an abstention. A `preload` row records the gateway decision. Confirm delivery separately in the host trace or with a harmless instruction unique to the skill. A successful MCP search and load alone cannot establish that the hook ran.

### Check what loaded

Keep using the host’s own skill menu or shortcut. A vault entry alone does not put a skill in every menu. If the host passes an explicit `$name` or `/name` to the vault load tool, it accepts that exact name. A host that intercepts an unknown command can stop it before it reaches the vault.

To inspect a run locally when the host supplies a run ID, use its enrollment ID from `gateway list` and the run ID from the host.

```sh
./bin/thehivecomb v2 gateway replay --gateway-dir "$GATEWAY_DIR" --harness-id "$HARNESS_ID" --run-id "$RUN_ID" --json
```

The local history distinguishes automatic preload, explicit OpenClaw shortcut delivery, vault tool calls and native reads. Rebuilding the prompt with the same shortcut and revision in one run leaves one delivery record. Only real tool calls and native reads count as loads for ranking. A revision can be complete, partial or unknown. A native read by name alone cannot verify the file. Delivery records an HTTP response finishing. A finish marker records the end of a run. Neither proves the agent followed the instructions or completed the task. These records exclude prompt text and keys and do not change ranking.


Reinstall the Claude Code hook (`install --target claude --apply`) before turning preload on: a hook from an older build sends no session id, so the same skill would be preloaded on every turn. `preload --action set` warns when it finds one.

For a beta.8 to beta.9 trial, keep the previous gateway and matching plugin available. [Update or roll back](upgrade.md) with the same vault, enrollments and usage history.

## Send feedback

If you tried the beta, fill in a [tester report](https://github.com/TheAngryPit/TheHiveComb/issues/new?template=tester.yml). Include where you stopped, how many minutes it took and whether you saw a skill load. The form is public. Leave out personal paths, prompts, keys and config files.

## Troubleshooting

- **Only the generic vault reminder:** In Claude Code and Codex, the hook falls back to this reminder when it cannot get a hint. The key may be missing or invalid, or the local service may be down. In OpenClaw, a failed hint can leave only the plugin’s usual vault guidance. Check the key setup without printing the key:

  ```sh
  ./bin/thehivecomb v2 gateway hint --gateway-dir "$GATEWAY_DIR" --json --action show
  ```

  If it says `hint_not_configured` and you want gateway hints, run the key helper from step 3. That result is normal for a fresh vault-only setup. You can also rerun the helper to replace an invalid key and test the new one. A quiet turn is normal when the prompt does not fit a skill.

- **MCP server shows as failed:** Rerun the `autostart` command from step 2. Check for `"listening":true`, then start a new host session. If the service still fails, read `gateway.log` in the gateway folder. If the service is listening but Claude Code still reports a failure, check it with `claude mcp list`. Use the same gateway folder for setup, install, and uninstall. Don’t share host config files: they can contain credentials.

- **Autostart says `launchctl_bootstrap_failed`:** launchd would not load the login agent, so no gateway started and no `gateway.log` exists. `launchctl_exit` and `launchctl_stderr` are launchctl's own answer. `Bootstrap failed: 5: Input/output error` usually means the terminal is not in your logged-in desktop session (for example over SSH) or an older job with the same label is stuck; log in at the Mac, or run `launchctl bootout gui/$(id -u)/com.theangryskills.gateway` and rerun step 2. Until it loads, run the `serve_command` from the reply in a terminal and leave that terminal open; your hosts reach that gateway the same way.

- **Codex asks to trust the hook, or no hint appears:** If you only want vault access, leave the hook untrusted. If you enabled gateway hints, Codex will not run an untrusted hook. Open `/hooks`, review the TheHiveComb `UserPromptSubmit` command, and trust that entry if it matches the install above. Open a fresh session and try the sample prompt again. If there is still no hint, check the key and gateway as described above.

## Stop the local service

Uninstall the hosts you connected using their respective removal instructions, including the separate ClawHub removal route if applicable. When no host still needs the gateway, run:

```sh
./bin/thehivecomb v2 gateway stop --gateway-dir "$GATEWAY_DIR" --json
```

This stops the local service however it was started: it removes the login service if launchd runs it, and ends the background process that `init` starts when launchd is not available. It signals a process only after confirming that it is this gateway, using the pid file in the gateway folder. Running it again is safe and answers `nothing_to_stop`. If the reply is `unavailable`, read its `reason` and `background` fields: `gateway_did_not_stop` means the process is still running, and `process_identity_unreadable` means it could not be confirmed as the gateway, so nothing was signalled. A gateway you started yourself with `serve` in a terminal is stopped with Ctrl-C there.

`autostart-remove` only removes the login service. On a Mac where `init` fell back to a background process it answers `ok` with `autostart_not_enabled` and leaves the gateway running, so use `stop`. (`blocked` is the answer on Linux.)

## What stays on disk

Stopping the service and uninstalling the hosts leaves these behind. Review the exact paths and move unwanted items to Trash after stopping the service. Your own vault is never touched by uninstall.

- **Sample vault**: `init` creates `sample-vault` next to the gateway folder (by default `~/.theangryskills/sample-vault`). The manual sample in step 4 instead creates the folder held in `VAULT_ROOT`; check that path before moving it to Trash.
- **Gateway folder** (`$GATEWAY_DIR`, by default `~/.theangryskills/gateway`): contains the registry, usage database `usage.sqlite`, `gateway.log`, hint settings, and `typesafe.key` if configured. After a clean uninstall `installs/` and `harnesses/` are empty. A receipt remains if its host is still installed or uninstall failed; resolve that first if you need to retry.
- **Claude Code skills folder**: Claude Code leaves an empty `~/.claude/skills/` (or `skills/` inside your `--claude-config-dir`). It is harmless. `rmdir ~/.claude/skills` removes it, and refuses if anything is in it.
- **OpenClaw settings entry**. OpenClaw can leave a disabled marker after uninstall. Run `openclaw config get plugins.entries.theangry-skills --json` in the same profile. If the result is exactly `{"enabled":false}`, you can leave it in place or remove it with `openclaw config unset plugins.entries.theangry-skills`. If you see other settings, review them first.

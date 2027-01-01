# Try TheHiveComb with Hermes

Keep your Hermes skills and shortcuts. Give Hermes access to one more procedure through a local vault. The first test uses a new profile, one sample skill and a temporary gateway. It leaves your usual profile alone. You can check the connection without a model login or a Jev key.

Already connected? [Update in place](upgrade.md). For an existing vault, use the [regular Hermes installer](https://github.com/TheAngryPit/TheHiveComb/blob/v0.1.0-beta.9/docs/install.md#hermes-vault-only) instead of creating a second enrollment.

## 1. Check your tools

Install the Hermes CLI separately. Use an ordinary account on macOS Apple silicon or Linux x86_64. Choose one Comb installation.

- **Homebrew**. Run `brew install theangrypit/tap/thehivecomb`. Set `COMB=thehivecomb` and `BUNDLE="$(brew --prefix theangrypit/tap/thehivecomb)/libexec"`.
- **[Signed release](https://github.com/TheAngryPit/TheHiveComb/releases/tag/v0.1.0-beta.9)**. [Verify the archive](upgrade.md#verify-a-signed-archive), extract it and enter its `thehivecomb` directory. Set `BUNDLE="$PWD"` and `COMB="$BUNDLE/bin/thehivecomb"`. A [built source checkout](https://github.com/TheAngryPit/TheHiveComb/blob/v0.1.0-beta.9/docs/install.md#1-get-the-code-and-build) works the same way.

Use a fresh terminal. Keep it open for the entire test. Run these checks first.

```sh
HERMES_BIN=$(command -v hermes)
"$HERMES_BIN" --version
"$COMB" --version
```

Check that `HERMES_BIN` is an absolute path and Comb prints `0.1.0-beta.9`. The archive and source routes need Node.js 26.15.1 or a newer 26.x patch. If a channel still offers the previous version, use the matching signed archive or wait.

## 2. Start a private trial

The following commands create a separate Hermes home, a vault and a gateway. Use a free loopback port. If you have configured a named Hermes profile, check that `hermes config path` below points inside the trial directory. Stop if it points elsewhere.

```sh
umask 077
TRIAL=$(mktemp -d "$HOME/comb-hermes.XXXXXXXX")
export HERMES_HOME="$TRIAL/hermes"
GATEWAY_DIR="$TRIAL/gateway"
VAULT_ROOT="$TRIAL/vault"
PORT=49873
mkdir -p "$HERMES_HOME/skills" "$VAULT_ROOT/meeting-checklist"
"$HERMES_BIN" config path
cat > "$VAULT_ROOT/meeting-checklist/SKILL.md" <<'SKILL'
---
name: meeting-checklist
description: Turn meeting notes into a checklist of action items with owners.
---
Start with the heading "Decisions into actions".
List each action as a checkbox, with its owner if known. Do not invent owners.
SKILL
"$COMB" v2 gateway serve --gateway-dir "$GATEWAY_DIR" --port "$PORT" --json &
COMB_PID=$!
```

Wait for `gateway_started` on your chosen port. If the gateway exits, stop here. Do not connect Hermes to an unknown listener. This command runs in the current terminal and installs no login service.

## 3. Connect only this profile

Preview the changes before applying them.

```sh
"$COMB" v2 gateway install --target hermes --hermes-bin "$HERMES_BIN" \
  --hermes-home "$HERMES_HOME" --gateway-dir "$GATEWAY_DIR" \
  --vault-root "$VAULT_ROOT" --port "$PORT" --json
```

Check every path. The installer adds one router skill, a local MCP entry named `theangry-skills` and a credential in this profile’s private `.env`. It keeps an uninstall receipt in the gateway directory. The router can point Hermes to the vault. The sample skill stays in the vault. Automatic prompt hooks are off.

```sh
"$COMB" v2 gateway install --target hermes --hermes-bin "$HERMES_BIN" \
  --hermes-home "$HERMES_HOME" --gateway-dir "$GATEWAY_DIR" \
  --vault-root "$VAULT_ROOT" --port "$PORT" --json --apply
"$HERMES_BIN" mcp test theangry-skills
```

A successful connection shows the available MCP tools. A connection alone tells you nothing about whether Hermes will use them.

## 4. Try two conversations

For this step, sign in through Hermes in the test profile with your usual provider. Keep your personal configuration and tokens out of the trial. A model call can incur costs and loaded content can reach that provider. Start `hermes` from this same terminal. Use one fresh session per request.

**Check access.** Ask “Load `meeting-checklist` from TheHiveComb. What heading does the procedure require?” If Hermes asks for tool approval, review just the requested read. Look for an MCP `load` returning the sample and the answer “Decisions into actions”.

**Check discovery.** Ask “Turn these meeting notes into actions. Mina will send the budget by Friday. Someone needs to book a room.” There is no skill name in that request. Check the tool history for a vault read. Then check the result.

```text
Decisions into actions
- [ ] Mina will send the budget by Friday.
- [ ] Book a room.
```

Equivalent wording is fine. A good answer has two checkboxes, keeps the deadline and leaves the room unassigned. Record a skipped search separately from a wrong instruction. For a control, try “What is 4 + 5?” in another session. It needs no procedure.

[Send a public beta report](https://github.com/TheAngryPit/TheHiveComb/issues/new?template=tester.yml) with your versions, language, whether a read happened and what needed correcting. Omit prompts, paths, files, tokens and logs. Comb sends us no automatic test report.

## 5. Undo the trial

If you signed in to a model provider, sign out of the trial account inside this test profile. Exit the Hermes session. If you enabled the optional adapter below, disable it first. Check that the paths still point at this trial. **Uninstall runs immediately** and revokes this enrollment.

```sh
"$COMB" v2 gateway uninstall --target hermes --hermes-bin "$HERMES_BIN" \
  --hermes-home "$HERMES_HOME" --gateway-dir "$GATEWAY_DIR" --json
"$HERMES_BIN" mcp list
```

Confirm the registration is gone. Check any files the uninstaller kept. Stop only the background job you started above, while it is still running in this shell.

```sh
jobs -l
```

Match the running gateway job and its PID to `COMB_PID` before stopping it.

```sh
kill "$COMB_PID"
wait "$COMB_PID"
unset HERMES_HOME
```

The trial directory still holds the sample, settings and local history. Review it before removing it. Close the trial terminal.

## Optional first-turn adapter

The regular setup above works on its own. [Rosetta and the Hermes adapter](rosetta.md#hermes-pilot-limits) are separate experiments. They require explicit configuration and can send eligible first messages and skill metadata to TypeSafe. The native lookup may also refresh Hermes’s public revocation list. Try them only in a disposable profile with public sample data. Hermes still owns native commands, permissions, `skill_view` and its usage history.

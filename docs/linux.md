# Linux preview for OpenClaw

Using Hermes? [Try a separate profile](hermes.md) with the same Linux archive. The steps on this page are for OpenClaw.

Try the sample vault without building from source. The Linux x86_64 archive includes the Comb gateway, CLI and matching OpenClaw plugin. The companion app, Jev key and separate ClawHub installation are unnecessary. Your existing OpenClaw model can still receive loaded instructions.

The initial test used Ubuntu 24.04 on x86_64 and OpenClaw 2026.12.12. Use Node 26.15.1 or a newer 26.x patch. Run the Comb CLI, Comb gateway and test OpenClaw gateway as the **same unprivileged Linux user**. That account must own the disposable profile and linked plugin copy and have access to the chosen model login. If the login belongs to another account, sign in separately for the test user. Do not copy credentials, transfer ownership back and forth or disable OpenClaw’s ownership checks. Keep your production gateway and its configuration separate. This preview does not install a system service.

Upgrading to beta.7 from beta.6? Use the [upgrade and recovery steps](upgrade.md) on an isolated test installation. If you already extracted the verified archive, check its README.txt and continue at [Start the sample gateway](#start-the-sample-gateway).

## Verify the download

Download the Linux archive, its checksum, the detached signature and the release public key from the [matching GitHub prerelease](https://github.com/TheAngryPit/TheHiveComb/releases) into a new directory. Compare the digest with the GitHub release and [verify the signature](upgrade.md#verify-a-signed-archive) before extraction. Stop if either check fails. Node 26.15.1 or a newer 26.x must be on PATH. Set VERSION to the exact published version you verified, without the leading v.

```sh
uname -m
node --version
openclaw --version
archive="thehivecomb-${VERSION:?Set VERSION to the verified release}-linux-x64.tar.gz" &&
sha256sum -c "$archive.sha256" &&
tar -xzf "$archive" &&
cd thehivecomb &&
cat README.txt
```

Check the source commit and plugin version in README.txt against the release. Stay in this directory and the same shell for the steps below.

## Start the sample gateway

Use a fresh test directory and a free loopback port. The test profile below uses its own openclaw.json. If you already prepared an isolated profile, set OPENCLAW_STATE_DIR to that directory instead. Never point it at your production state. Keep the two gateways on separate ports.

```sh
umask 077
TEST_ROOT=$(mktemp -d "$HOME/comb-test.XXXXXXXX")
export OPENCLAW_STATE_DIR="$TEST_ROOT/openclaw"
export OPENCLAW_CONFIG_PATH="$OPENCLAW_STATE_DIR/openclaw.json"
mkdir -p "$OPENCLAW_STATE_DIR"
test -e "$OPENCLAW_CONFIG_PATH" || printf '%s\n' '{"gateway":{"mode":"local"}}' > "$OPENCLAW_CONFIG_PATH"
GATEWAY_DIR="$TEST_ROOT/gateway"
PORT=49873
OPENCLAW_BIN=$(command -v openclaw)
./bin/thehivecomb init --hosts none --gateway-dir "$GATEWAY_DIR" --port "$PORT" --json
```

With `--hosts none`, exit code 1 and `no_host_connected` are expected at this step. Continue only if the reason is exactly that and `check.loaded` is `meeting-checklist`. This intentionally leaves Claude Code and Codex disconnected.

## Connect only the test profile

Review the bundled plugin first. The installer accepts its conversation-read capability and links the plugin into the chosen profile. Automatic suggestions start off. Do not install a second copy from ClawHub.

```sh
./bin/thehivecomb v2 gateway install --target openclaw \
  --openclaw-bin "$OPENCLAW_BIN" --openclaw-state-dir "$OPENCLAW_STATE_DIR" \
  --gateway-dir "$GATEWAY_DIR" --vault-root "$TEST_ROOT/sample-vault" \
  --port "$PORT" --json --apply
```

Confirm `"hint": false`. Use the same state and config environment variables for your isolated OpenClaw process. Set up the model in that profile using your usual provider, then start or reload only that test gateway on its own free port. Claude through OpenClaw needs no separate Comb enrollment. Do not restart the machine's shared gateway.

In a fresh test session ask **“Use vault_load to load meeting-checklist and tell me its first step.”** Check the tool result for the name and successful status. Then try **“Turn these meeting notes into actions. Sam will send the draft on Friday. The review has no owner yet.”** Record whether the skill loaded and whether the answer kept the review unassigned. With hints off the agent chooses whether to look it up. A plausible answer alone does not establish a load.

For a separate shortcut check, start a fresh turn with `/meeting-checklist` followed by the same notes. Record the OpenClaw version, runtime and whether you used the API or Control UI. Check the gateway’s load record as well as the reply. The model can produce a checklist on its own even when the shortcut fails. Beta.5 recognizes timestamped API shortcuts. A later tool call by the model is different from automatic shortcut delivery. The explicit `vault_load` test above works independently.

## Remove and report

Stop the isolated OpenClaw process first. Keep the test directory until removal succeeds.

```sh
./bin/thehivecomb v2 gateway uninstall --target openclaw \
  --openclaw-bin "$OPENCLAW_BIN" --openclaw-state-dir "$OPENCLAW_STATE_DIR" \
  --gateway-dir "$GATEWAY_DIR" --json
./bin/thehivecomb v2 gateway stop --gateway-dir "$GATEWAY_DIR" --json
```

Review any retained files. OpenClaw may leave a disabled marker and a broken `plugin-skills/skill-vault` link in the test profile after it has loaded the entry skill. Check the uninstall report for retained links. Inspect it with `readlink "$OPENCLAW_STATE_DIR/plugin-skills/skill-vault"`. Comb leaves host-managed links alone. Do not remove a link used by another installation. The sample vault and test profile remain local. Close this test shell before returning to your normal profile.

[Send a voluntary beta report](https://github.com/TheAngryPit/TheHiveComb/issues/new?template=tester.yml). Include OS, architecture, Node and OpenClaw versions, build commit, hints setting, both outcomes and uninstall result. Small libraries are welcome. Omit prompts, paths, tokens, logs and configuration. [Report vulnerabilities privately](https://github.com/TheAngryPit/TheHiveComb/security/advisories/new).

# Linux preview for OpenClaw

Try the sample vault without building from source. The Linux x86_64 archive includes the Comb gateway, CLI and matching OpenClaw plugin **0.1.0-beta.3**. The companion app, Jev key and separate ClawHub installation are unnecessary. Your existing OpenClaw model can still receive loaded instructions.

The first test target is Ubuntu 24.04 on x86_64 with Node 26.14.0 and OpenClaw 2026.12.12. Use a disposable OpenClaw profile and an unprivileged user on the same machine. Keep your production gateway and its configuration separate. This preview does not install a system service.

## Verify the download

Download the Linux archive and its adjacent checksum from the [Linux prerelease](https://github.com/TheAngryPit/TheHiveComb/releases/tag/v0.1.0-beta.3-linux.1) into a new directory. Compare the digest with the GitHub release before extraction. Node 26.14.0 or a newer 26.x must be on PATH.

```sh
uname -m
node --version
openclaw --version
sha256sum -c thehivecomb-0.1.0-beta.3-linux-x64.tar.gz.sha256 &&
tar -xzf thehivecomb-0.1.0-beta.3-linux-x64.tar.gz &&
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

## Remove and report

Stop the isolated OpenClaw process first. Keep the test directory until removal succeeds.

```sh
./bin/thehivecomb v2 gateway uninstall --target openclaw \
  --openclaw-bin "$OPENCLAW_BIN" --openclaw-state-dir "$OPENCLAW_STATE_DIR" \
  --gateway-dir "$GATEWAY_DIR" --json
./bin/thehivecomb v2 gateway stop --gateway-dir "$GATEWAY_DIR" --json
```

Review any retained files. OpenClaw may leave a disabled marker. The sample vault and test profile remain local. Close this test shell before returning to your normal profile.

[Send a voluntary beta report](https://github.com/TheAngryPit/TheHiveComb/issues/new?template=tester.yml). Include OS, architecture, Node and OpenClaw versions, build commit, hints setting, both outcomes and uninstall result. Small libraries are welcome. Omit prompts, paths, tokens, logs and configuration. [Report vulnerabilities privately](https://github.com/TheAngryPit/TheHiveComb/security/advisories/new).

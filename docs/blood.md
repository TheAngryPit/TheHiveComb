# Try the Blood gateway

The packaged gateway chooses Blood at startup for compatible local owner vaults. Keep using the same commands and shortcuts. The CLI and setup tools still use Node 26.15.1 or later on the 26.x line. Installing just the OpenClaw plugin does not install a gateway.

A fresh setup can start on Node while the first host connects. At the next restart, the gateway checks the registered vaults, provider settings and native executable. An incompatible configuration keeps Node and reports the reason in `engine_fallback`. Changing these settings while the gateway runs does not switch engines. Restart when idle before using a new layout or provider.

If a locally managed OpenClaw plugin needs a refresh, automatic startup uses Node for that run. It binds the port before touching the plugin. Check the returned plugin status and restart OpenClaw when idle if required. A later gateway restart can use Blood. A held rollback remains in place. An explicit Blood start refuses a pending refresh.

## Check an existing installation

Run `thehivecomb v2 gateway doctor --gateway-dir "$GATEWAY_DIR" --json` with the candidate CLI. It previews the next automatic start without restarting the service or calling a model. Check `next_engine` and any `engine_fallback`. The running process reports `engine` in its own `gateway_started` event after restart.

Each enrollment keeps its own vault. A registered owner vault such as `~/.agents/skills` can stay outside the gateway profile when both are inside the same OS account's home. Use a canonical directory owned by that account. The vault and its ancestors through the home directory must be free of group and other write access. Keep the gateway and vault separate. No folders are enrolled by discovery.

The provider can keep a configured `.key` file directly in the private parent of the gateway directory. The folder and file must be owned by the account and private. The key must be a regular file with one link. Existing in-gateway key paths still work.

If the check reports an incompatible layout, keep the existing Node service while reviewing the paths. Do not copy secrets into the vault, loosen permissions or convert managed registrations to owner registrations. To revert engine selection on this version, add `--engine node` to the existing serve command when the service is idle.

## First run

Start with a separate private directory and a trusted sample skill. Keep the gateway and vault folders side by side. Run as the account that owns both. Choose a free loopback port. The enrollment command displays a token once. Keep it private.

```sh
umask 077
profile="$(mktemp -d)"
mkdir -p "$profile/vault/brief"
printf '%s\n' '---' 'name: brief' 'description: Summarize an assignment' '---' 'List the owner and deadline. Mark missing values as unassigned.' > "$profile/vault/brief/SKILL.md"
./bin/thehivecomb v2 gateway enroll --gateway-dir "$profile/gateway" --mode owner-vault --host hermes --vault-root "$profile/vault" --json
./bin/thehivecomb v2 gateway serve --gateway-dir "$profile/gateway" --port 4792 --json
```

Use the printed loopback URL and that host's token in a disposable client. See the [Hermes guide](hermes.md). Check that a named load returns the instructions. Stop the foreground process with Ctrl-C. Remove only the sample profile after disconnecting the test client.

## Switch and reverse

Keep the previous package intact. Stop its foreground process before switching. Use the same gateway directory, enrollment and port. Start the new package with the serve command above. Check a permitted load and a revoked token. If it fails, stop the candidate and run the previous package's serve command without the engine flag. Leave the gateway directory in place to preserve newer usage and revocations. Follow [the plugin rollback steps](upgrade.md) separately if you updated OpenClaw. To keep the current release and use Node, add `--engine node` to the serve command. Use `--engine blood` only to require Blood and refuse an incompatible setup.

## Limits

Blood requires a private local registry and canonical vault paths below the parent of the gateway directory. Other layouts use Node. Use a private key file directly in the gateway directory for optional TypeSafe hints or preload. Blood supports the standard TypeSafe origin and loopback HTTP. Keep custom remote endpoints on Node. Enabling a provider can send request text and skill metadata to it and incur charges.

OpenClaw's optional inlinePreload combines selection and delivery when preload is enabled. Keep compactHistory off unless you grant model request access and want previous verified injections of different skills omitted from eligible embedded requests. By default, the request must explicitly start a new, independent task for this omission to apply. Leave `independentTasks` off for conversations that can include follow-ups. Stored conversation history is unchanged. Neither option is required for manual loads.

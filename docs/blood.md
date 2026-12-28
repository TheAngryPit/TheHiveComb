# Try the Blood gateway

The Bloody Beta adds an optional foreground gateway for owner vaults. The usual gateway, login items and shortcuts keep their current behavior. The OpenClaw plugin alone does not install the executable. Use the complete package for your platform. The CLI still needs Node 26.15.1 or later on the 26.x line.

## First run

Start with a separate private directory and a trusted sample skill. Keep the gateway and vault folders side by side. Run as the account that owns both. Choose a free loopback port. The enrollment command displays a token once. Keep it private.

```sh
umask 077
profile="$(mktemp -d)"
mkdir -p "$profile/vault/brief"
printf '%s\n' '---' 'name: brief' 'description: Summarize an assignment' '---' 'List the owner and deadline. Mark missing values as unassigned.' > "$profile/vault/brief/SKILL.md"
./bin/thehivecomb v2 gateway enroll --gateway-dir "$profile/gateway" --mode owner-vault --host hermes --vault-root "$profile/vault" --json
./bin/thehivecomb v2 gateway serve --gateway-dir "$profile/gateway" --port 4792 --engine blood --json
```

Use the printed loopback URL and that host's token in a disposable client. See the [Hermes guide](hermes.md). Check that a named load returns the instructions. Stop the foreground process with Ctrl-C. Remove only the sample profile after disconnecting the test client.

## Switch and reverse

Keep the previous package intact. Stop its foreground process before switching. Use the same gateway directory, enrollment and port. Start the new package with the serve command above. Check a permitted load and a revoked token. If it fails, stop the candidate and run the previous package's serve command without the engine flag. Leave the gateway directory in place to preserve newer usage and revocations. Follow [the plugin rollback steps](upgrade.md) separately if you updated OpenClaw. Existing autostart services continue to use Node.

## Limits

This preview requires a private local registry and canonical vault paths below the parent of the gateway directory. Keep other layouts on the default engine. Use a private key file directly in the gateway directory for optional TypeSafe hints or preload. Blood supports the standard TypeSafe origin and loopback HTTP. Keep custom remote endpoints on Node. Enabling a provider can send request text and skill metadata to it and incur charges.

OpenClaw's optional inlinePreload combines selection and delivery when preload is enabled. Keep compactHistory off unless you grant model request access and want previous verified injections of different skills omitted from eligible embedded requests. Stored conversation history is unchanged. Neither option is required for manual loads.

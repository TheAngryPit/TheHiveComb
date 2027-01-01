# Update a beta.8 gateway to beta.9

Keep your existing gateway directory, vault, port and host profiles. For ClawHub installs, confirm the matching beta.9 plugin is available before changing the gateway. Keep the matching beta.8 archive for recovery. You do not need to export skills, reconnect hosts or run SQL.

The packaged gateway checks [Blood compatibility](blood.md) each time it starts. Keep the same vault and enrollments. For a manual recovery on the new version, add `--engine node` to the gateway serve command. Remove this flag before returning to a release that predates engine selection. ClawHub plugins stay under ClawHub management.

## Automatic updates for direct installations

Use the [optional standalone updater](managed-updates.md) to check on startup and roll back failed activations. Homebrew and ClawHub keep control of their own installs.

## Preview a signed direct download

For a release archive, you can preview the source without changing anything. The version must be chosen explicitly from the release notes.

```sh
thehivecomb update --version 0.1.0-beta.9
```

To fetch the release into a new private staging folder, pass an existing private directory you own. The command downloads only from GitHub release asset hosts and verifies the detached signature using the Comb release key before reporting success.

```sh
thehivecomb update --version 0.1.0-beta.9 --download "$HOME/Downloads/comb-staging"
```

The parent directory must already exist and not be writable by other users. The command prints the new folder, the verified file and its SHA-256. For older macOS releases distributed as tarballs, add `--format tar.gz`. Signature verification authenticates the file bytes, not its release version. Verify the version after inspecting the package. This command does not install, restart, check for a running gateway, update a plugin or perform rollback. For Homebrew and other managed installations continue using the manager. To apply a direct download, follow the update and recovery steps below.

## Update in place

1. Wait until the gateway is idle. Note the running version, service command and gateway directory. Keep the previous verified gateway and matching plugin available. Keep your usual private backup. If you back up the gateway folder, stop all writers first and copy the whole folder to protected storage. A live SQLite file alone can miss recent changes. The folder can contain keys.
2. Update the gateway through the same channel. With Homebrew, run `brew update` and `brew upgrade theangrypit/tap/thehivecomb` when the new version is available. For a release archive, verify its checksum and [detached signature](#verify-a-signed-archive) before extracting it to a new folder. For a source install, build the selected revision separately. Use Node 26.15.1 or a newer 26.x release.
3. Restart the existing service with the new executable. Keep its original arguments, including any custom paths and port. For a macOS login agent, preview `thehivecomb v2 gateway autostart --gateway-dir "$GATEWAY_DIR" --port "$PORT" --json` with your existing values. Check the paths, then repeat with `--apply`. For a foreground gateway, stop the old command and run the new `bin/thehivecomb v2 gateway serve --gateway-dir "$GATEWAY_DIR" --port "$PORT" --json`. Keep that terminal open.
4. Check the plugin result in the new gateway's startup output. On macOS with autostart, check the latest startup entry in `$GATEWAY_DIR/gateway.log`. On startup, beta.9 replaces a verified older local copy linked by the Comb installer with its bundled copy. This needs no download. It keeps the same directory, token, permissions and settings. After `plugin_updated`, restart OpenClaw when idle so the running process loads the new files. For a [ClawHub installation](https://github.com/TheAngryPit/TheHiveComb/blob/v0.1.0-beta.9/docs/clawhub.md#update-a-clawhub-copy), use the registry update steps. Remote enrollments and independently managed plugins need their own update. Never install a second copy or uninstall to update. Uninstall revokes enrollment.

**Hermes, Claude Code and Codex.** Keep your enrollment. Verify `thehivecomb --version` using the executable you chose, then [check the result](#check-the-result). For Hermes run `hermes mcp test theangry-skills` in the same profile. Existing Hermes users do not need to install the optional adapter. If you tried an experimental adapter, disable it in the test profile before changing versions.

## Check the linked plugin

Run these commands with the new executable. Both preview changes. Add `--apply` to **one** command to perform that action.

```sh
thehivecomb v2 gateway plugin-update --gateway-dir "$GATEWAY_DIR" --json
thehivecomb v2 gateway plugin-rollback --gateway-dir "$GATEWAY_DIR" --json
```

A listening gateway can report a blocked plugin update. Check that the installer receipt, active enrollment, token file and plugin path still match the original OpenClaw configuration. The updater requires a readable JSON config. It leaves local edits, extra files and unrecognized versions alone. Keep any local edits separately before restoring an exact original copy. A rollback keeps that release on hold through restarts. Use `plugin-update --apply` to retry it deliberately. Only the last verified previous copy is available for rollback.

If the process stopped during a swap, wait for all installer operations to finish. For `plugin_lock_unavailable`, check the owner and process in `openclaw-update.lock` in the gateway directory. Remove only a confirmed abandoned lock after stopping writers. Restart the new gateway to finish the recorded swap. Preserve the receipt and backup directories if recovery is blocked.

## Check the result

Use the installed command below, or the corresponding `./bin/thehivecomb` from your archive. Set `GATEWAY_DIR` to the directory you already use. The default is `$HOME/.theangryskills/gateway`.

```sh
thehivecomb v2 gateway list --gateway-dir "$GATEWAY_DIR" --json
thehivecomb v2 gateway usage --action summary --gateway-dir "$GATEWAY_DIR" --json
```

Check that the same hosts appear. The default summary shows up to 50 skills. Choose a trusted skill already in the list and note its load count. If the history is empty, choose a known vault skill. In a connected client, load that skill through the vault and check the returned instructions. Repeat the summary and confirm its count increased. The summary covers the last 30 days by default. A native shortcut that bypasses the vault will not prove a gateway write.

## Recover or return to beta.8

- **Interrupted update.** Restart the new gateway against the same directory and retry the load. SQLite rolls back an unfinished change.
- **Need the previous version.** When idle, preview and apply `plugin-rollback` with the new executable if the linked plugin changed. For a foreground gateway, stop the new command and run the saved beta.8 gateway with the same directory, port and profiles. For a macOS login agent, use the saved beta.8 executable to preview `v2 gateway autostart --gateway-dir "$GATEWAY_DIR" --port "$PORT" --json` with the original label and any custom arguments. Verify the proposed paths and repeat with `--apply`. This replaces the launch command and restores startup at login. Killing the process alone lets launchd start the newer version again. Restart OpenClaw when idle after switching back. For Homebrew keep the verified beta.8 archive and Node available for this step, as an upgrade may remove an older keg. If you separately updated a ClawHub plugin, follow its release instructions to return to the matching version. Repeat the checks above. Keep the current database so loads recorded after the upgrade survive. Do not restore an older snapshot over it.
- **Unreadable history or missing loads.** If the summary reports `usage_store_unreadable`, shows unexpected empty history or fails to count a load, check the directory, account, free disk space and running version. If that fails, stop and keep the data for recovery. Never delete the database, change its version or clear usage as a repair. Report the two versions, platform, failed step and redacted reason. Keep the database, paths, prompts, keys and tokens private.

These steps start at beta.8. For beta.7, use the [beta.8 upgrade instructions](https://github.com/TheAngryPit/TheHiveComb/blob/v0.1.0-beta.8/docs/upgrade.md) first. For beta.6, first use the [beta.7 upgrade instructions](https://github.com/TheAngryPit/TheHiveComb/blob/v0.1.0-beta.7/docs/upgrade.md). For beta.4, start with the [beta.5 migration guide](https://github.com/TheAngryPit/TheHiveComb/blob/aa99767940391a8f142689b8131ee1533b358f40/docs/upgrade.md) first. Private builds with a different database format need a compatible gateway.

## Verify a signed archive

For each signed release, obtain the matching `.sig` file and the Comb release public key. Verify the public key fingerprint independently before trusting the file. The Ed25519 fingerprint is `SHA256:g8m2krEKjjPXM2ZLpgm8xq80+7YwGG/xWWo+2WiUuM4`. Set `ARCHIVE` to the downloaded archive path and `PUBLIC_KEY` to the verified public key path. Use OpenSSH with signature support.

```sh
ssh-keygen -lf "$PUBLIC_KEY"
```

After confirming the fingerprint, run the following in a fresh directory. Stop if verification fails. Extract only the verified archive.

```sh
( set -e
  signers=$(mktemp)
  trap 'rm -f "$signers"' EXIT
  printf 'thehivecomb ' > "$signers"
  cat "$PUBLIC_KEY" >> "$signers"
  ssh-keygen -Y verify -f "$signers" -I thehivecomb -n thehivecomb-release -s "$ARCHIVE.sig" < "$ARCHIVE"
)
```

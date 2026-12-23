# Update a beta.4 gateway

Keep your existing gateway directory, vault, port and host profiles. The first write adds optional fields to the local usage history automatically. You can interrupt this update and retry it. You do not need to export skills, reconnect hosts or run SQL.

## Update in place

1. Wait until the gateway is idle. Note the running version, service command and gateway directory. Keep the previous verified gateway and matching plugin available. Keep your usual private backup. If you back up the gateway folder, stop all writers first and copy the whole folder to protected storage. A live SQLite file alone can miss recent changes. The folder can contain keys.
2. Update the gateway through the same channel. With Homebrew, run `brew update` and `brew upgrade theangrypit/tap/thehivecomb` when the new version is available. For a release archive, verify its checksum and extract it to a new folder. For a source install, build the selected revision separately. Use Node 26.15.1 or a newer 26.x release.
3. Restart the existing service with the new executable. Keep its original arguments, including any custom paths and port. For a macOS login agent, preview `thehivecomb v2 gateway autostart --gateway-dir "$GATEWAY_DIR" --port "$PORT" --json` with your existing values. Check the paths, then repeat with `--apply`. For a foreground gateway, stop the old command and run the new `bin/thehivecomb v2 gateway serve --gateway-dir "$GATEWAY_DIR" --port "$PORT" --json`. Keep that terminal open.
4. Check the gateway with your current client first. If you installed OpenClaw through the bundled installer, leave its linked plugin in place. Switching gateway archives does not replace that copy. Running the installer again can report `already_installed`. Uninstalling revokes its enrollment. This procedure covers the gateway only. For a ClawHub plugin, follow its separate release instructions after verifying the gateway. Keep your permissions and hint settings.

## Check the result

Use the installed command below, or the corresponding `./bin/thehivecomb` from your archive. Set `GATEWAY_DIR` to the directory you already use. The default is `$HOME/.theangryskills/gateway`.

```sh
thehivecomb v2 gateway list --gateway-dir "$GATEWAY_DIR" --json
thehivecomb v2 gateway usage --action summary --gateway-dir "$GATEWAY_DIR" --json
```

Check that the same hosts appear. The default summary shows up to 50 skills. Choose a trusted skill already in the list and note its load count. If the history is empty, choose a known vault skill. In a connected client, load that skill through the vault and check the returned instructions. Repeat the summary and confirm its count increased. The summary covers the last 30 days by default. A native shortcut that bypasses the vault will not prove a gateway write.

## Recover or return to beta.4

- **Interrupted update.** Restart the new gateway against the same directory and retry the load. SQLite rolls back an unfinished change. The gateway adds only the missing fields.
- **Need the previous version.** Stop the new gateway when idle. Run the saved beta.4 gateway with the same directory, port and profiles. Keep the original beta.4 plugin in place. If you separately updated a ClawHub plugin, follow its release instructions to return to the matching version. Repeat the checks above. Keep the current database so loads recorded after the upgrade survive. Do not restore an older snapshot over it.
- **Unreadable history or missing loads.** If the summary reports `usage_store_unreadable`, shows unexpected empty history or fails to count a load, check the directory, account, free disk space and running version. If that fails, stop and keep the data for recovery. Never delete the database, change its version or clear usage as a repair. Report the two versions, platform, failed step and redacted reason. Keep the database, paths, prompts, keys and tokens private.

This return path covers the public beta.4 database format. A private development build that already wrote format 9 requires a compatible build. Do not open it with beta.4. Earlier public versions have separate compatibility requirements.

While beta.4 runs, its older attribution rules apply. It can credit another session's load to a pending suggestion. If you enabled optional decision measurements in the newer version, beta.4 cannot clear or expire those measurements. Use the newer version to manage that history. Clearing usage deletes history and is never part of an update.

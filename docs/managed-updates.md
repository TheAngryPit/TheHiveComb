# Automatic updates for direct installations

The optional launcher checks for updates **when the gateway starts**. It never installs a scheduled task or stops a running service. Keep using Homebrew for a Homebrew installation and ClawHub for a registry plugin.

Keep the updater outside the gateway installation so recovery works even if a gateway fails. The signed beta.9 CLI only stages downloads. This separate launcher handles activation. Use Node 26.15.1 or later on the 26.x line and OpenSSH with signature verification. Before unpacking, verify the updater archive against the independently trusted Comb release key with fingerprint `SHA256:g8m2krEKjjPXM2ZLpgm8xq80+7YwGG/xWWo+2WiUuM4`.

## Existing beta.9 launchers

The standalone beta.9 updater does not recognize versions such as `0.1.0-beta.9.2`. Replace the updater once after the new signed updater is published. Keep your existing managed directory and gateway data. Download `thehivecomb-updater-0.1.0-beta.9.2.tar.gz` and its `.sig` from the official release, and [verify both the signature and the independently trusted public key](upgrade.md#verify-a-signed-archive) before unpacking into a separate directory. Do not overwrite the old updater until the new one works.

Set `UPDATER` to the new `thehivecomb-updater/dist/src/update-launch.js` and keep `INSTALL` pointing to your existing managed directory. When the gateway is idle, run:

```sh
node "$UPDATER" --recover "$INSTALL"
node "$UPDATER" --auto "$INSTALL" --channel beta
"$INSTALL/current/bin/thehivecomb" --version
```

If your service starts via the old updater, update its command to use the verified new `UPDATER` path before the next start. Preserve the old updater and its original command for recovery. A Homebrew or ClawHub installation should use its existing manager. A previous rollback may hold beta.9.2; use the explicit `--apply` command only when deliberately retrying that release.

## Set up

Keep the original installation and back up the data. From the unpacked updater, create an empty private directory separate from both gateway and vault. Install your current supported version first to establish a rollback target. Here the example starts at beta.8.

```sh
UPDATER="$PWD/dist/src/update-launch.js"
INSTALL="$HOME/.thehivecomb-managed"
mkdir -m 700 "$INSTALL"
node "$UPDATER" --apply "$INSTALL" --version 0.1.0-beta.8
"$INSTALL/current/bin/thehivecomb" --version
```

For a local archive append `--archive /absolute/path/to/file` with the original filename and its .sig alongside it. The first installation has no previous release.

## Start the gateway

Keep the same account and environment. Set GATEWAY_DIR to the absolute path of the existing gateway data and PORT to its port. When idle, stop the old gateway through its usual supervisor. Replace its foreground command with the following. Never start both.

```sh
node "$UPDATER" --start "$INSTALL" beta "$GATEWAY_DIR" "$PORT"
```

The beta channel selects stable and beta releases. Use stable to exclude prereleases. Each start contacts the public GitHub releases API. When offline, the launcher tries the verified current installation. A changed installation or unresolved transaction can block startup. For custom arguments use the one-shot command during a maintenance window, then launch via current/bin/thehivecomb with the original arguments.

```sh
node "$UPDATER" --auto "$INSTALL" --channel beta
```

The command verifies the signature, version and launcher. A disposable gateway loads a synthetic skill before and after the switch, without inference calls. A failed activation restores the previous pointer. Real vault, port, plugin or provider failures after handoff require manual rollback. Check one normal skill and enrollment after restarting. Linked plugins may refresh on startup. Handle any plugin rollback separately.

## Recover

Choose the appropriate command when idle. The first only recovers interrupted switches. The second selects the previous version.

```sh
node "$UPDATER" --recover "$INSTALL"
node "$UPDATER" --rollback "$INSTALL"
```

Recovery runs before the next update or launch. Rollback leaves the database and vault in place. Automatic checks hold the rejected version until a newer release appears. Explicit apply can reselect it. If lock ownership or integrity cannot be established, keep the directory intact and use the original verified installation. Never delete a lock blindly. Older installed versions remain on disk. Do not move the managed root or edit its release directories.

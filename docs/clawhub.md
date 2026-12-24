# OpenClaw via ClawHub

Check that both the GitHub release and ClawHub package are available before upgrading. If either is missing, keep your current pair.

Use **@theangrypit/thehivecomb 0.1.0-beta.6** with the matching [Comb gateway](https://github.com/TheAngryPit/TheHiveComb/releases/tag/v0.1.0-beta.6). OpenClaw calls the installed plugin `theangry-skills`. Choose the exact version below even if registry labels change.

**Already connected?** [Update the gateway](upgrade.md) first. If you linked the bundled plugin through the Comb installer, follow [the linked plugin checks](upgrade.md#check-the-linked-plugin) and stop there. Only [update through ClawHub](#update-a-clawhub-copy) if you originally installed through ClawHub. Both copies use the same plugin ID.

## Verify beta.6 before enabling or restarting

Use `openclaw plugins inspect theangry-skills` in the same profile. For an exact beta.6 pin, check these values against the [release notes](https://github.com/TheAngryPit/TheHiveComb/releases/tag/v0.1.0-beta.6).

```text
Source: clawhub
Spec: clawhub:@theangrypit/thehivecomb@0.1.0-beta.6
Version: 0.1.0-beta.6
ClawPack sha256: b73c5d57a73dbbe009ff70f3d37d331cc535648e682bcd11a6fcff05eea1c35b
```

A normal update may keep the original version selector in `Spec`. Check that it still identifies the same package and publisher. Verify the installed `Version` and ClawPack hash independently of that selector. Stop if the source, publisher, installed version or hash differs or cannot be verified. OpenClaw can report `provenance-invalid` for this community plugin. ClawHub links the package to source but provides no build attestation. A matching hash identifies the package. If your policy requires official provenance, leave the plugin disabled.

## First install on macOS

1. Use a fresh default OpenClaw profile in an isolated macOS account with no custom state or config overrides. These commands target that account’s default profile. Follow [steps 1, 2 and 4](install.md#1-get-the-code-and-build) to build the gateway, start it and choose a sample vault. Keep that terminal open and the test OpenClaw gateway stopped. Skip the local plugin installer.
2. Check the [publisher and version](https://clawhub.ai/theangrypit/plugins/thehivecomb) and review the conversation-read capability before accepting it. The hook can read messages and modify the prompt. Loaded instructions can reach the host model even with automatic hints off.
3. Install once. Explicitly disable the plugin before granting vault access. Some OpenClaw versions keep existing defaults with `--no-enable`.

```sh
openclaw plugins install clawhub:@theangrypit/thehivecomb@0.1.0-beta.6 --no-enable --accept-capabilities
openclaw plugins disable theangry-skills
openclaw plugins inspect theangry-skills
```

Confirm `Status: disabled` and [verify the package](#verify-beta6-before-enabling-or-restarting) before enrollment.

Continue at **Run once** in the [enrollment and configuration steps](../integrations/openclaw/README.md#clawhub-beta). Save the enrollment ID, confirm `hint` is false and check for a successful `vault_load` of `meeting-checklist` in a fresh session.

[Remove the ClawHub plugin and revoke its enrollment](../integrations/openclaw/README.md#remove-the-clawhub-plugin).

## Update a ClawHub copy

Use the same account, profile and terminal settings throughout. Confirm the selected profile owns the ClawHub installation before making changes. Wait until its gateway is idle. Back up the profile and record the enabled state, version, vault and hint settings.

```sh
openclaw plugins inspect theangry-skills
openclaw plugins update theangry-skills --dry-run
```

If beta.6 is already installed, verify it and skip replacement. Otherwise confirm the publisher and ClawHub source, then **stop the OpenClaw gateway that owns the inspected copy** before applying either update.

- If the preview offers beta.6, run `openclaw plugins update theangry-skills` and inspect the result.
- A **pinned beta.5** can report “up to date”. Only for that case, replace the plugin files with the exact version below.
- For any other result, stop and check the version available from the publisher.

```sh
openclaw plugins install clawhub:@theangrypit/thehivecomb@0.1.0-beta.6 --force
openclaw plugins inspect theangry-skills
```

After either update path, [verify the package](#verify-beta6-before-enabling-or-restarting) and check the saved settings before restarting. Keep the existing enrollment. To roll back, restore the previous trusted ClawHub version, check the same settings and follow the [gateway recovery steps](upgrade.md#recover-or-return-to-beta5).

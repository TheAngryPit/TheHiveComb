# TheHiveComb

**Public beta for OpenClaw, Codex and Claude Code on macOS.** Keep skills in one folder and let your agents find and load them as needed. Keep using your usual shortcuts. In OpenClaw you can also choose which agents see each skill.

Anyone can try the beta. No signup or participant limit. [Report a test](https://github.com/TheAngryPit/TheHiveComb/issues/new?template=tester.yml), [open an issue](https://github.com/TheAngryPit/TheHiveComb/issues/new/choose) or [send a pull request](CONTRIBUTING.md). Even a failed setup helps. Please [report security problems privately](SECURITY.md).

The core will stay free and open source under MIT. We may offer paid hosting or enterprise features later. No plans or pricing have been decided. Your own model providers may charge for use.

## Install on macOS

Coming from ClawHub? Follow the [OpenClaw plugin setup](integrations/openclaw/README.md#install) to connect the local gateway without installing a second copy.

The gateway runs from source. You need Git, Node.js 26 with npm, Rust with Cargo and a C compiler. [Clone and build](docs/install.md), then keep the checkout in place for the login service.

For Claude Code or Codex, preview the setup first. If the preview looks right, run the second command.

```sh
./bin/thehivecomb init --dry-run
./bin/thehivecomb init
```

This starts a local gateway, connects detected Claude Code and Codex installations and checks that a skill loads. It creates a sample library (vault) if needed. [Use your own vault](docs/install.md#fast-path-one-command) or [share one with Git](docs/install.md#share-a-vault-with-git).

| Host | What the install adds |
| --- | --- |
| [Claude Code](docs/install.md#claude-code) | HTTP MCP connection, router skill, and prompt hook |
| [Codex](docs/install.md#codex) | HTTP MCP connection, router skill, and prompt hook that you review and trust separately for hints |
| [OpenClaw](docs/install.md#openclaw) | Local plugin with vault tools and an optional prompt hint |
| [Hermes (additional, vault only)](docs/install.md#hermes-vault-only) | HTTP MCP connection and router skill, no automatic hint |

## Quick start: watch a skill load

Open a fresh session with the sample vault. Ask “Find and load `meeting-checklist` from TheHiveComb.” Look for `load` or OpenClaw’s `vault_load` returning that skill. A checklist alone proves nothing about access.

Search and load need no TypeSafe key. If you want automatic suggestions, [review what leaves your machine](#privacy-what-leaves-your-machine) before enabling hints. TypeSafe calls can cost money even when no suggestion appears. New OpenClaw installs through TheHiveComb start with hints off. [Check older or manually linked plugins](docs/install.md#openclaw) because an unset option allows OpenClaw’s own model to decide.

To test automatic discovery, [ask without naming the skill](docs/install.md#check-the-prompt-path).

## Why a hint?

In a [Claude Code benchmark](bench/skill-trigger/README.md#claude-code-results), the agent loaded the right skill on **2 of 77 requests without a hint** and **51 of 77 with one**. All 77 had a matching skill, but none mentioned skills. The benchmark used the OpenClaw plugin’s hint code; it did not test the gateway hint code used by the installed Claude Code and Codex hooks.

In [controlled OpenClaw trials](bench/skill-trigger-openclaw/README.md#controlled-openclaw-results), the agent loaded the labelled skill in **70 of 120** target trials without the hint and **103 of 120** with it. With hints, it also loaded a skill in **9 of 60** trials where none matched. These tests measured skill selection. They did not score task completion.

## How it works

- **One vault, no copies.** Point the installers at one folder, separate from the hosts’ own skills directories. Each skill lives in a subfolder with a `SKILL.md`. Agents can look up a skill without listing the entire vault in every prompt.
- **Local access.** The gateway listens on loopback. Agents read skill instructions and resources on demand over [MCP](https://modelcontextprotocol.io/) or through the OpenClaw plugin’s vault tools.
- **A hint is not a load.** If enabled, a hint can name one skill, suggest a short list to check, or stay quiet. The agent still decides whether to load and use a skill.

## Privacy: what leaves your machine

**Local vault does not mean local inference.** With the gateway hint configured, the host hook sends up to the first **4,000 characters** of your prompt to the local gateway. On a model call the gateway sends prompt text, skill names and descriptions, and sometimes excerpts from shortlisted skills to TypeSafe’s Jev. OpenClaw can also pass part of the previous assistant reply. If you choose OpenClaw’s own decision model for hints instead, its configured provider handles the hint data.

The vault is not uploaded as a folder. A loaded skill, its resources, or a search result can enter the agent’s context and reach the host’s configured model provider even with hints off. Start with the sample vault and non-sensitive prompts.

## Uninstall

Installed from ClawHub? Use the [ClawHub removal steps](integrations/openclaw/README.md#remove-the-clawhub-plugin). For source installs, use the uninstall step for [Claude Code](docs/install.md#claude-code), [Codex](docs/install.md#codex), [OpenClaw](docs/install.md#openclaw), or [Hermes (additional, vault only)](docs/install.md#hermes-vault-only). Review anything the uninstaller reports as kept. Once your hosts are disconnected, [stop the local service](docs/install.md#stop-the-local-service) with `./bin/thehivecomb v2 gateway stop --gateway-dir "$GATEWAY_DIR" --json`. It does not delete your vault, gateway data, or key file; [what stays on disk](docs/install.md#what-stays-on-disk) lists each one and how to remove it.

## Status

Formerly TheAngrySkills. The old `theangry-skills` command still works.

In a live OpenClaw rollout through 1 December 2026, 27.7% of single-skill hints were followed by a recorded load. The [live results and their limits](bench/skill-trigger-openclaw/README.md#live-vs-bench) explain what changed in December and how to measure your own install.

Tried the beta? A short [tester report](https://github.com/TheAngryPit/TheHiveComb/issues/new?template=tester.yml) helps us see whether the right skill loaded and whether it improved the result. Try the same task as usual and tell us if you had to correct the agent. Please leave out prompts, keys, configuration files and personal paths.

## Check what helped

[Compare rankings locally](docs/shadow.md) to see how individual skill revisions would rank if each skill in a completed run received credit. The report leaves live suggestions unchanged.

[Check paired task outputs](bench/outcomes/README.md) against expected files or JSON fields. A completed run can still fail the check. When repeated failures suggest a missing procedure, you can review a private draft before asking your harness to create or update a skill.

## Development and contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for reporting an issue, running the npm checks, or sending a patch. For install problems, include the host, the failed step, and redacted output. Don’t include real prompts, vault content, keys, or host config files.

## License

[MIT](LICENSE)

[Search, audit and import skill libraries from the CLI](docs/library.md)

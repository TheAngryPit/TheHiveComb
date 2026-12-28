# TheHiveComb beta.7

**Try a skill in Hermes without installing a copy there.** This beta opens testing to Hermes users. The standard connection uses the existing vault tools and one router skill. You keep your native commands and decide whether to try anything more.

## Start with one procedure

[Follow the Hermes walkthrough](hermes.md) in a fresh terminal. It gives you a sample, a local gateway and a separate Hermes profile. Check a named load first. Then give Hermes the meeting notes in your usual language, without naming the skill. Did it find the procedure, keep the deadline and leave the unknown owner blank?

[Report what happened](https://github.com/TheAngryPit/TheHiveComb/issues/new?template=tester.yml). A missed search, a correct answer without a skill and a loaded skill that made no difference are all useful results. Reports are public. Keep prompts, credentials, paths and logs private.

## What changes for other users

- [OpenClaw](clawhub.md), [Claude Code](install.md#claude-code) and [Codex](install.md#codex) share the same gateway search improvements. The optional [Rosetta index](rosetta.md) can match some Portuguese, English and German requests across languages. It leaves original files alone.
- The [Hermes adapter](rosetta.md#hermes-pilot-limits) is an experiment for the first message in a new CLI session. It needs existing native visibility and an explicitly configured gateway. Leave it off for the first test.
- `thehivecomb --version` identifies the installed CLI. Check the process you actually use if you have several installations.

The default setup needs no Jev key. Your usual model can receive anything you load. Optional remote suggestions and vocabulary generation can send additional data and incur charges. [Review the data flows](../README.md#privacy-and-optional-costs) before opting in.

## Update or go back

Use the [signed gateway for your platform](https://github.com/TheAngryPit/TheHiveComb/releases/tag/v0.1.0-beta.7) or the Homebrew tap. [Keep the same vault, enrollments and usage history](upgrade.md). ClawHub users should wait until the matching `0.1.0-beta.7` plugin is available. If an update fails, keep the current database and [return to beta.6](https://github.com/TheAngryPit/TheHiveComb/blob/v0.1.0-beta.7/docs/upgrade.md#recover-or-return-to-beta6).

[Compare beta.6 with beta.7](https://github.com/TheAngryPit/TheHiveComb/compare/v0.1.0-beta.6...v0.1.0-beta.7)

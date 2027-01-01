# TheHiveComb documentation

[Product icon](brand/icon.png) · [Back to the project](../README.md) · [Report a test](https://github.com/TheAngryPit/TheHiveComb/issues/new?template=tester.yml)

## Start here

[Pi Roam session vaults](../integrations/pi/roam/README.md) · [Beta.9.3 candidate notes](releases/beta.9.3.md)

[Ubuntu 24.04 x86_64 preview](linux.md) · Prebuilt gateway and bundled OpenClaw plugin. No companion app required.

[The Bloody Beta](blood.md) · [Beta.9 release notes](releases/beta.9.md) · [Update or roll back a beta.8 gateway](upgrade.md) · [Install it yourself](install.md) · [Instructions for an agent](install-agent.md)

| I want to… | Guide |
| --- | --- |
| Connect Codex or Claude Code | [Build](install.md#1-get-the-code-and-build) and [preview setup](install.md#fast-path-one-command) |
| Connect OpenClaw | [ClawHub plugin](clawhub.md) or [source installer](install.md#openclaw). Choose one route. |
| Try Hermes | [Disposable profile and sample](hermes.md) or [connect an existing vault](install.md#hermes-vault-only) |
| Search across languages | [Rosetta and the optional Hermes adapter](rosetta.md) |
| Share skills across machines | [Share a vault with Git](install.md#share-a-vault-with-git) |
| Choose which agents see a skill | [OpenClaw visibility and permissions](../integrations/openclaw/README.md#which-skills-each-agent-sees) |
| Review and import a library | [Compare native and vault skills](library.md) |
| Troubleshoot setup or remove a host | [Troubleshooting](install.md#troubleshooting) · [ClawHub removal](../integrations/openclaw/README.md#remove-the-clawhub-plugin) · [Stop the service](install.md#stop-the-local-service) |

## Suggestions and context

A hint suggests a skill. Preload can put its instructions directly into the prompt. Both can add latency and provider costs. Start with a sample vault and verify what reaches the host before enabling either.

- [Choose vault access or hints](install.md#choose-vault-only-or-add-hints) and [test the prompt path](install.md#check-the-prompt-path).
- [Configure OpenClaw hints](../integrations/openclaw/README.md#hint-configuration) and [review preload limits for large libraries](large-preload.md).
- [Measure follow-through](install.md#measure-what-happened-after-a-hint) and [compare rankings locally](shadow.md) without changing live suggestions.

## What the tests measure

[OpenClaw with 227 skills](eval/openclaw-227/README.md) compares native discovery, an Executor bridge and beta.3 with Jev. See the [540 anonymized session rows](eval/openclaw-227/trials.csv) and [recalculate the results](eval/openclaw-227/check.mjs).

[Check OpenClaw delivery with Jev](../bench/evolution/openclaw-jev.md). The offline run uses synthetic decisions. The optional live run reports model calls, timing and delivery. A correct selection alone cannot tell you whether the skill improved the answer.


Selection, loading and a better answer are different outcomes. Historical trials below used different setups. They cannot establish a speed, cost or accuracy advantage for this beta.

In a [Claude Code benchmark](../bench/skill-trigger/README.md#claude-code-results), the agent loaded the right skill on **2 of 77 requests without a hint** and **51 of 77 with one**. All 77 had a matching skill, but none mentioned skills. The benchmark used the OpenClaw plugin’s hint code. It did not test the gateway hint code used by the installed Claude Code and Codex hooks.

In [controlled OpenClaw trials](../bench/skill-trigger-openclaw/README.md#controlled-openclaw-results), the agent loaded the labelled skill in **70 of 120** target trials without the hint and **103 of 120** with it. With hints, it also loaded a skill in **9 of 60** trials where none matched. These tests measured skill selection. They did not score task completion.

In a live OpenClaw rollout through 1 December 2026, 27.7% of single-skill hints were followed by a recorded load. The [live results and their limits](../bench/skill-trigger-openclaw/README.md#live-vs-bench) explain what changed in December and how to measure your own install.

For a direct test of the result, [compare paired task outputs](../bench/outcomes/README.md) against expected files or JSON fields. See the [benchmark guide](../bench/README.md) for costs, test suites and reproduction steps.

## Development

[Contributing](../CONTRIBUTING.md) · [Rust engine](rust-engine.md) · [Public development decision](adr/0001-develop-in-public.md) · [Security](../SECURITY.md)

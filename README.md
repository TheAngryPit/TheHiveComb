![TheHiveComb — Bloody Beta](docs/brand/bloody-banner.jpg)

# TheHiveComb

[![CI](https://img.shields.io/github/actions/workflow/status/TheAngryPit/TheHiveComb/ci.yml?branch=main&style=flat-square&label=ci)](https://github.com/TheAngryPit/TheHiveComb/actions/workflows/ci.yml) [![License](https://img.shields.io/github/license/TheAngryPit/TheHiveComb?style=flat-square)](LICENSE)

## You already wrote the skill. Why teach it to every agent?

You have a skill that turns meeting notes into actions. It keeps deadlines and never invents an owner. It works in Claude Code. Then you ask Hermes to do the same job, in Portuguese. Will it find the procedure, or make up its own?

**TheHiveComb lets Hermes, OpenClaw, Codex and Claude Code share one local skill vault.** Keep your everyday shortcuts where they are. Store a procedure once and choose which hosts can read it. An agent can search the vault and load just the instructions and files it needs. You can narrow access further for each OpenClaw agent.

A bigger library shouldn’t mean a bigger prompt on every turn. Discovery still costs context, and an agent can skip a search. The beta gives you a way to see what loaded and check whether it helped.

> **Public beta.** Keep a backup of your vault and the previous gateway before updating. If a workflow breaks, [report the steps](https://github.com/TheAngryPit/TheHiveComb/issues/new/choose) without prompts, tokens or private files. [Upgrade and recovery](docs/upgrade.md).

**[Try the Hermes beta](docs/hermes.md)** · [The Bloody Beta · how the gateway starts](docs/blood.md) · [Documentation](docs/README.md) · [Report a test](https://github.com/TheAngryPit/TheHiveComb/issues/new?template=tester.yml)

## Already have skills?

In the [beta.9.4 candidate](docs/releases/beta.9.4.md), run `thehivecomb onboard` before connecting an agent. It lists existing skill folders, groups links to the same folder and leaves access unchanged. [Check a dev profile, inspect agent access or choose which vault skills to share](docs/onboarding.md). This command is newer than beta.9.3.

## Get started

On Apple silicon or Linux x86_64, install the gateway with Homebrew.

```sh
brew install theangrypit/tap/thehivecomb
thehivecomb --version
```

Look for `0.1.0-beta.9`. You can also [verify a signed download](docs/upgrade.md#verify-a-signed-archive) from [GitHub Releases](https://github.com/TheAngryPit/TheHiveComb/releases/tag/v0.1.0-beta.9) or [build from source](docs/install.md#1-get-the-code-and-build). **Already installed?** [Upgrade or roll back](docs/upgrade.md) with your existing vault and history. Check that the matching plugin is available before updating a ClawHub installation.

On macOS, [enter the installed directory](docs/install.md#use-a-prebuilt-gateway) before following commands that start with `./bin/`. Installing the gateway leaves your agents alone. Connect **one host** to a sample vault first. Use trusted skills and non-sensitive data. [Check what can reach a model provider](#privacy-and-optional-costs).

| Host | First test |
| --- | --- |
| [Hermes](docs/hermes.md) | Create a test profile, connect the vault and try two requests. No prompt hook or Jev key required. |
| [OpenClaw](docs/clawhub.md) | Use the ClawHub plugin or the [bundled copy](docs/install.md#openclaw). Choose one. See the [Linux walkthrough](docs/linux.md) for a disposable gateway. |
| [Codex](docs/install.md#codex) | Connect the vault tools and router skill. Review hook trust separately. |
| [Claude Code](docs/install.md#claude-code) | Connect the vault tools, router skill and prompt hook. Check permissions in a fresh session. |

Asking an agent to set it up? Give it the [installation guide for agents](docs/install-agent.md) and tell it which host to connect.

> Set up TheHiveComb for Hermes in a fresh test profile with the sample vault. Leave automatic suggestions off. Show me what loaded and how to undo setup.

[Rosetta](docs/rosetta.md) adds optional discovery across English, Portuguese and German. Its vocabulary is limited. Experimental model-specific guidance in OpenClaw must be enabled explicitly. The separate Hermes pre-roll trial requires one exact, preapproved test message and a skill Hermes can already see.

## Try it in a real conversation

1. In a fresh session, ask “Find and load `meeting-checklist` from TheHiveComb.” Look for a successful `load` or `vault_load` returning the skill.
2. In another fresh session, ask “Turn these meeting notes into actions. Sam will book the room. Someone needs to send the agenda.”
3. Check whether the agent found the skill on its own and produced a checklist with Sam assigned to the room and the agenda left unassigned. Compare with your usual result. An agent can answer correctly without loading the skill.

[See what loaded](docs/install.md#check-what-loaded) · [Control OpenClaw agent access](integrations/openclaw/README.md#which-skills-each-agent-sees) · [Import skills](docs/library.md) · [Review benchmark evidence](docs/README.md#what-the-tests-measure)

## How soon does the right skill reach the agent?

[![OpenClaw with 227 skills. Comb delivered the target within five seconds in 46 of 73 eligible trials. Native and the Executor bridge had zero by then.](docs/eval/openclaw-227/highlights.png)](docs/eval/openclaw-227/README.md)

In **beta.3**, we ran 540 read-only OpenClaw sessions with a library of 227 skills. Of the 73 requests with a shared target, Comb with Jev delivered the expected skill in 64 by the end of the turn. It took longer to finish a turn and used **11.4% more uncached Luna tokens** than native OpenClaw. We measured delivery only. The five-second cutoff was chosen after the run. The Executor result is specific to our bridge. These figures describe that OpenClaw run only. We have no equivalent beta.7 Hermes result.

[How we scored the 540 sessions](docs/eval/openclaw-227/README.md) · [Anonymized CSV](docs/eval/openclaw-227/trials.csv) · [Check the numbers](docs/eval/openclaw-227/check.mjs)

An experimental multilingual development run examined 296 synthetic requests per model, including follow-ups and neutral requests. It identified the intended procedure in all 600 procedure cases and produced 880 correct responses out of 888 requests. The run used a specialized test setup and simulated actions. It did not compare against native discovery in the same run and does not establish performance for this release. [Methods and limits](docs/releases/beta.9.md#development-evidence).

## Privacy and optional costs

Search and load work without a TypeSafe key. The regular Hermes setup does not add a prompt hook. The [experimental adapter](docs/rosetta.md#hermes-pilot-limits) has separate permissions and data flows. New OpenClaw installs following our guides start with hints off. If you configure the plugin yourself, [set the hint option explicitly](integrations/openclaw/README.md#hint-configuration). Leaving it unset enables hints. Granting conversation access lets the plugin read messages for shortcuts even with hints off.

**Local vault does not mean local inference.** With the gateway hint configured, the host hook sends up to the first **4,000 characters** of your prompt to the local gateway. On a model call the gateway sends prompt text, skill names and descriptions, and sometimes excerpts from shortlisted skills to TypeSafe’s Jev. OpenClaw can also pass part of the previous assistant reply. If you choose OpenClaw’s own decision model for hints instead, its configured provider handles the hint data.

The vault is not uploaded as a folder. A loaded skill, its resources, or a search result can enter the agent’s context and reach the host’s configured model provider even with hints off. Start with the sample vault and non-sensitive prompts.

Model calls can cost money even when no suggestion appears. [Review the options](docs/install.md#choose-vault-only-or-add-hints) before enabling hints or [preload](docs/large-preload.md).

## Help test the beta

Anyone can join. There is no signup or participant limit. [Tell us what happened](https://github.com/TheAngryPit/TheHiveComb/issues/new?template=tester.yml), even if setup failed. Did the intended skill load? Did it help you finish the task with fewer corrections?

[Issues](https://github.com/TheAngryPit/TheHiveComb/issues/new/choose) and [pull requests](CONTRIBUTING.md) are welcome. Leave out personal paths, prompts, keys, logs and vault content. [Report vulnerabilities privately](SECURITY.md).

## Uninstall

Follow the removal steps for [ClawHub](integrations/openclaw/README.md#remove-the-clawhub-plugin), [OpenClaw from source](docs/install.md#openclaw), [Codex](docs/install.md#codex), [Claude Code](docs/install.md#claude-code) or [Hermes](docs/install.md#hermes-vault-only). For the [Hermes trial](docs/hermes.md#5-undo-the-trial), use its own cleanup steps. After disconnecting the last host, [stop the service](docs/install.md#stop-the-local-service) and [review what stays on disk](docs/install.md#what-stays-on-disk). Your vault stays in place.

## License

This beta comes without warranty to the extent allowed by law. Your mandatory rights remain unchanged.

The core will always be free and open source under [MIT](LICENSE). We may offer paid hosting or enterprise features later. No plans or pricing have been decided.

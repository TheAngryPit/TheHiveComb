![TheHiveComb — Public beta](docs/brand/banner.png)

# TheHiveComb

[![CI](https://img.shields.io/github/actions/workflow/status/TheAngryPit/TheHiveComb/ci.yml?branch=main&style=flat-square&label=ci)](https://github.com/TheAngryPit/TheHiveComb/actions/workflows/ci.yml) [![License](https://img.shields.io/github/license/TheAngryPit/TheHiveComb?style=flat-square)](LICENSE)

## Your agent shouldn’t need a reminder that you wrote a skill for this.

You wrote a release checklist after a deploy went sideways. Three weeks later, you ask a different agent to ship a fix. It makes up a new checklist. The one you wrote was sitting in another agent’s folder.

**TheHiveComb gives OpenClaw, Codex and Claude Code one local library of skills.** Keep using your usual shortcuts. When you forget the name, your agent can search the vault and load the instructions it needs. You decide which skills each host can see, and can narrow access further for individual OpenClaw agents.

Our bet is simple. **Your library should grow without every conversation getting longer.** Keep your everyday skills in the host, put the long tail in the vault, and check what actually loaded.

**Public beta on macOS · [Linux x86_64 preview](docs/linux.md)** · [Documentation](docs/README.md) · [Report a test](https://github.com/TheAngryPit/TheHiveComb/issues/new?template=tester.yml) · [Open an issue](https://github.com/TheAngryPit/TheHiveComb/issues/new/choose)

**Before you install**, try a non-sensitive task and grant access only to skills you trust. Check [what can reach a model provider](#privacy-and-optional-costs). This beta comes without warranty to the extent allowed by law. Your mandatory rights remain unchanged. See the [MIT license](LICENSE) and [security reporting instructions](SECURITY.md).

## Get started

Testing the [beta.6 candidate](docs/beta-6.md) from beta.5? [Update or roll back without losing usage history](docs/upgrade.md).

On Apple silicon or Linux x86_64, check the [release downloads](https://github.com/TheAngryPit/TheHiveComb/releases) for your platform. If you already installed the gateway from our tap, run `brew update` and `brew upgrade theangrypit/tap/thehivecomb`. Update Node as well with `brew upgrade node@26`. Restart the Comb gateway when idle so the running process picks up the patch. The gateway refreshes eligible linked plugins. [Update a ClawHub copy separately](docs/clawhub.md#update-a-clawhub-copy). Keep your existing vault and profile.

**Installing it yourself?** Use the [macOS walkthrough](docs/install.md). **Asking an agent?** Give it the [agent installation guide](docs/install-agent.md) and name the host you want to connect.

> Set up TheHiveComb for OpenClaw on this Mac with the sample vault. Keep automatic hints off. Show me which skill loaded and how to undo setup.

[Build the local gateway](docs/install.md#1-get-the-code-and-build) with Git, Node.js 26.15.1 or later in the 26.x line, npm, Rust with Cargo and a C compiler. Keep the checkout in place for the login service. Start with the sample vault and a non-sensitive task.

| Host | How to connect |
| --- | --- |
| OpenClaw | Use the [ClawHub plugin guide](docs/clawhub.md) for beta.5, or [install from source](docs/install.md#openclaw). Both require the gateway. Choose one route. |
| Codex | [Connect Codex](docs/install.md#codex) for vault tools and a router skill. Review and trust the prompt hook separately for hints. |
| Claude Code | [Connect Claude Code](docs/install.md#claude-code) for vault tools, a router skill and a prompt hook. |

For Codex and Claude Code, you can preview setup from the built checkout. Check which hosts it found before applying.

```sh
./bin/thehivecomb init --dry-run
./bin/thehivecomb init
```

To connect only one host or choose an existing vault, see [setup options](docs/install.md#fast-path-one-command). [Hermes](docs/install.md#hermes-vault-only) also supports vault access without automatic hints.

## Try it in a real conversation

1. In a fresh session, ask “Find and load `meeting-checklist` from TheHiveComb.” Look for a successful `load` or `vault_load` returning the skill.
2. In another fresh session, ask “Turn these meeting notes into actions. Sam will book the room. Someone needs to send the agenda.”
3. Check whether the agent found the skill on its own and produced a checklist with Sam assigned to the room and the agenda left unassigned. Compare with your usual result. An agent can answer correctly without loading the skill.

[See what loaded](docs/install.md#check-what-loaded) · [Control OpenClaw agent access](integrations/openclaw/README.md#which-skills-each-agent-sees) · [Import skills](docs/library.md) · [Review benchmark evidence](docs/README.md#what-the-tests-measure)

## How soon does the right skill reach the agent?

[![OpenClaw with 227 skills. Comb delivered the target within five seconds in 46 of 73 eligible trials. Native and the Executor bridge had zero by then.](docs/eval/openclaw-227/highlights.png)](docs/eval/openclaw-227/README.md)

In our read-only test, Comb with Jev delivered the expected skill more often, but took longer to finish a turn and used **11.4% more uncached Luna tokens** than native OpenClaw. We measured delivery only. The five-second cutoff was chosen after the run. The Executor result is specific to our bridge.

[How we scored the 540 sessions](docs/eval/openclaw-227/README.md) · [Anonymized CSV](docs/eval/openclaw-227/trials.csv) · [Check the numbers](docs/eval/openclaw-227/check.mjs)

## Privacy and optional costs

Search and load work without a TypeSafe key. New OpenClaw installs following our guides start with hints off. If you configure the plugin yourself, [set the hint option explicitly](integrations/openclaw/README.md#hint-configuration). Leaving it unset enables hints. Granting conversation access lets the plugin read messages for shortcuts even with hints off.

**Local vault does not mean local inference.** With the gateway hint configured, the host hook sends up to the first **4,000 characters** of your prompt to the local gateway. On a model call the gateway sends prompt text, skill names and descriptions, and sometimes excerpts from shortlisted skills to TypeSafe’s Jev. OpenClaw can also pass part of the previous assistant reply. If you choose OpenClaw’s own decision model for hints instead, its configured provider handles the hint data.

The vault is not uploaded as a folder. A loaded skill, its resources, or a search result can enter the agent’s context and reach the host’s configured model provider even with hints off. Start with the sample vault and non-sensitive prompts.

Model calls can cost money even when no suggestion appears. [Review the options](docs/install.md#choose-vault-only-or-add-hints) before enabling hints or [preload](docs/large-preload.md).

## Help test the beta

Anyone can join. There is no signup or participant limit. [Tell us what happened](https://github.com/TheAngryPit/TheHiveComb/issues/new?template=tester.yml), even if setup failed. Did the intended skill load? Did it help you finish the task with fewer corrections?

[Issues](https://github.com/TheAngryPit/TheHiveComb/issues/new/choose) and [pull requests](CONTRIBUTING.md) are welcome. Leave out personal paths, prompts, keys, logs and vault content. [Report vulnerabilities privately](SECURITY.md).

## Uninstall

Follow the removal steps for [ClawHub](integrations/openclaw/README.md#remove-the-clawhub-plugin), [OpenClaw from source](docs/install.md#openclaw), [Codex](docs/install.md#codex), [Claude Code](docs/install.md#claude-code) or [Hermes](docs/install.md#hermes-vault-only). After disconnecting the last host, [stop the service](docs/install.md#stop-the-local-service) and [review what stays on disk](docs/install.md#what-stays-on-disk). Your vault stays in place.

## License

The core will always be free and open source under [MIT](LICENSE). We may offer paid hosting or enterprise features later. No plans or pricing have been decided.

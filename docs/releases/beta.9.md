<img align="right" src="../brand/bloody-beta.png" width="156" alt="TheHiveComb Bloody Beta">

# TheHiveComb 0.1.0-beta.9 · The Bloody Beta

TheHiveComb gives agents access to a local skill vault across OpenClaw, Hermes, Codex and Claude Code. The gateway uses Blood on supported configurations, with the existing Node gateway available as a fallback.

## In this beta

- OpenClaw has optional model-specific guidance for Gemma, Haiku and Luna. This requires `COMB_MODEL_ADAPT=1` and a matching `COMB_MODEL_PROFILE`. It does not change the skill in the vault.
- The OpenClaw plugin can use an optional search map to expand queries. This requires both `THEHIVECOMB_ADAPTIVE_SEARCH=1` and an absolute `THEHIVECOMB_SEARCH_MAP` path.
- Experimental JSON response delivery is separately configured. See the [plugin guide](../../integrations/openclaw/README.md#experimental-json-response-delivery) for its limits.
- Hints and preload remain configurable. They can send prompt text and skill metadata to a provider and may add cost. Review [privacy and optional costs](../../README.md#privacy-and-optional-costs) before enabling them.

Model-specific guidance and the search map are experimental. The test results below do not establish their reliability for other requests, models or catalogs.

For inline procedure guidance, enable hints, gateway preload and `inlinePreload`. Set `COMB_MODEL_ADAPT=1` on the Blood gateway. Start OpenClaw with `COMB_MODEL_ADAPT=1` and `COMB_MODEL_PROFILE=gemma`, `haiku`, or `luna`. Start in a separate test profile. Remove the variables from both processes and restart them when idle to return to the normal route. Check what the agent received and whether the outcome was correct. A successful load does not prove the skill helped.

## Installation and updates

Install the gateway from the [signed release](https://github.com/TheAngryPit/TheHiveComb/releases/tag/v0.1.0-beta.9) or the Homebrew tap. OpenClaw users can use the bundled plugin or the [ClawHub package](../clawhub.md). Choose one installation route and check that the gateway and plugin versions match before updating.

Keep the previous verified package and back up your gateway data before changing versions. Follow the [upgrade and rollback guide](../upgrade.md) for your installation route.

## Development evidence

On 31 December 2026, an OpenClaw development setup ran 296 synthetic requests per model in persistent sessions of up to 12 turns. The panel covered five languages and mixed-language requests. Each model received 150 initial procedure requests, 50 follow-ups and 96 neutral requests. Actions were simulated.

| Model | Correct answers | Strict passes | Procedure cases identified |
| --- | ---: | ---: | ---: |
| Gemma 4 E2B local | 296/296 | 294/296 | 200/200 |
| Luna medium | 288/296 | 286/296 | 200/200 |
| Haiku 5.5 high | 296/296 | 294/296 | 200/200 |

Across the three models, 600/600 procedure cases were identified, 880/888 answers were correct and 874/888 passed the strict criteria. A strict neutral pass required a correct answer without search, tool use, selection receipt or attempted Jev call. The same panel was used for each model. These counts describe requests in this test, not distinct skills or a guarantee for all languages.

The test used experimental model profiles, search guidance and an additional Gemma adapter. The setup could compute some self-contained literal answers locally, so these are system results. It did not include a simultaneous native-only control. The next confirmation run was interrupted by HTTP 402 responses from TypeSafe and remained incomplete. The results above are historical development evidence, not a score for the final beta.9 package or evidence of a speed or token advantage.

## Help us test

Tell us what loaded, whether it helped, and where setup or an update failed in a [tester report](https://github.com/TheAngryPit/TheHiveComb/issues/new?template=tester.yml). Leave prompts, keys, private paths and vault content out of the report. Report security issues through the [private disclosure route](../../SECURITY.md).

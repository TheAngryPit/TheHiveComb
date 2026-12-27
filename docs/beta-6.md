# TheHiveComb beta.6

Can your agent find a team procedure when you describe the task in your own words? Try it in the language you use at work, especially if you usually write compound words.

## What changed

- With hints off, the OpenClaw plugin gives the agent guidance on checking team procedures before it drafts a reply. The agent still decides when to search.
- Vault search handles more compound words and Unicode spelling variants. A generic action word alone is weak evidence for a match.
- The gateway indexes visible metadata for large preload requests and overlaps independent filesystem checks. It still checks access before returning a skill. Jev and the existing confidence thresholds stay in place.

## Try it in a test profile

Use the gateway and its bundled OpenClaw plugin, both 0.1.0-beta.6. For an existing beta.5 test installation, follow the [beta.6 update and rollback guide](https://github.com/TheAngryPit/TheHiveComb/blob/v0.1.0-beta.6/docs/upgrade.md). For a clean trial, use the sample vault from the release checkout and [link the plugin locally](install.md#openclaw). Keep hints and preload off for the first pass.

1. In a fresh session, ask “Turn these meeting notes into a checklist. Mina will send the budget by Friday. Someone needs to book a room.” Check whether the agent searches and reads the procedure. Separately, check for two checkboxes, Mina on the budget item and no invented owner for the room.
2. Repeat in your usual language, then try the explicit load in the install guide. If only the explicit request works, report that difference.
3. Ask a simple arithmetic question in a new session. Check whether the agent needlessly consults the vault.

[Send a public test report](https://github.com/TheAngryPit/TheHiveComb/issues/new?template=tester.yml) with the model, language, host version, hint settings and what the agent actually did. Leave out prompts, files, personal paths, credentials and logs.

## Known limits

Discovery can still fail before the first tool call. A successful load alone tells us nothing about the final answer. See the [Linux reproduction](https://github.com/TheAngryPit/TheHiveComb/pull/66) and follow-ups for [small models](https://github.com/TheAngryPit/TheHiveComb/issues/71) and [extra calls and tokens](https://github.com/TheAngryPit/TheHiveComb/issues/72). The experimental formatting for small models is outside this build.

Thanks to [@holgergruenhagen](https://github.com/TheAngryPit/TheHiveComb/issues/60#issuecomment-7871875494) for testing on Linux with a real skill library and sharing the follow-up that helped us reproduce the discovery problem.

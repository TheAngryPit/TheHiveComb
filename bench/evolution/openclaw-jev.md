# OpenClaw Jev hook evaluation

Build first with `npm run build`. Run `node bench/evolution/openclaw-jev.mjs` for an offline synthetic model fixture. It uses a temporary synthetic vault and isolated loopback gateway, invokes the actual plugin hook through a simulated host API, and cleans up the temporary directory after the run. No existing gateway, vault, or configuration is modified.

For an optional paid Jev run, explicitly provide an existing key file: `node bench/evolution/openclaw-jev.mjs --live --key-file /absolute/path/to/key`. Only synthetic prompts, descriptions and skill content are sent. The run caps model calls at 12 and never prints the key, request bodies, or paths. It does not retrieve a key automatically. Calls can incur provider charges.

JSON reports timing and model request counts, expected skill identification and body delivery separately. Assertions cover preload and its same-run repeat, a fresh-session hint, a neutral request and an explicit shortcut. A model's uncertain or different answer makes the live check fail; fixture success is not live model proof. This simulated host does not establish a live OpenClaw session or whether the agent applied the skill. Task utility is unscored; use the existing `bench/outcomes` benchmark for outcome evaluation.

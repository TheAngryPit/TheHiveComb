# Offline host catalog probe

The probe reads a frozen synthetic panel's `skills.json` and `vault/<name>/SKILL.md`. It does not read task files. Provide the panel and output directories, Hermes payload root and bundled Python. The four CLI paths default to their executables on `PATH` and may be overridden.

```sh
python3 bench/rosetta/hosts/probe.py \
  --panel /path/to/panel --output-dir /path/to/host-tests \
  --hermes-root /path/to/hermes-payload \
  --hermes-python /path/to/hermes-python \
  --codex /path/to/codex --claude /path/to/claude \
  --openclaw /path/to/openclaw --clawhub /path/to/clawhub \
  --full-clawhub
```

All options also accept `ROSETTA_` environment variables named after the option in uppercase with underscores, except `--full-clawhub`. Omit that switch for the quicker catalog test and one-skill install. The full run refuses to overwrite an existing `clawhub-vault`.

`results.json` contains each candidate's returned description, visibility and completeness. Codex uses app-server `skills/list`; Hermes calls its installed `skills_list` tool; OpenClaw uses `skills list --json`; Claude Code uses SDK control initialization with `--bare` and `--add-dir`. Claude appends ` (project)` to descriptions, which the comparison accounts for. These are catalog interfaces and do not establish which descriptions a model receives.

With `--full-clawhub`, a local HTTP registry provides synthetic metadata and archives to the installed ClawHub CLI, which installs all 227 skills into a disposable OpenClaw workspace. `clawhub.json` records per-skill exit codes and source and installed hashes, registry requests, the native OpenClaw catalog and per-candidate results. `clawhub-vault` contains only the installed `SKILL.md` files, copied after hash verification. This tests the client against a fixture, not the public registry or its security scans. A separate local OpenClaw install checks copied bytes and records its isolated gateway refresh outcome.

The HTTP proxy points to a closed local port except loopback. This is not an operating-system network sandbox. No model prompt, provider call or credentials are supplied. Temporary fixture homes are removed on exit.

The probe requires Python 3.9 or later. Run the offline synthetic catalog regression with `python3 bench/rosetta/hosts/test_probe.py`. Failed, malformed or explicitly incomplete catalog responses abort the probe; a valid empty catalog remains a valid observation. The regression does not run host CLIs or use network access.

# thehivecomb bench

A reproducible benchmark for one question: when you ask a coding agent for something and never mention skills, does it find and load the right skill, and does it leave skills alone when none fits?

The contract, fixed before any result, is `bench/SPEC.md`. This file says how to run it and read it.

## Run it

```
thehivecomb bench doctor
thehivecomb bench run --host claude --arms all --trials 3 --dry-run
thehivecomb bench run --host claude --arms all --trials 3 --out ./bench-run
thehivecomb bench report ./bench-run
thehivecomb bench suite
```

- `doctor` lists which hosts and arms can run here and why the others cannot. It prints the vendor's own install command for a missing product and installs nothing.
- `--dry-run` prints the plan and the number of host calls. It writes nothing.
- A stopped run resumes: run the same command again with the same `--out`. Finished trials are not repeated. A changed `--trials`, `--arms`, `--host` or suite against an existing run is refused (exit 2).
- `--max-trials <n>` stops after n trials, which is the quickest way to try a small slice.
- `--retry-errors` runs again the trials that ended in an infrastructure error (host would not start, signed out, rate limited, MCP server lost, no result). Timeouts, max turns and host errors after real work stay in the rates and are not retried.
- `--concurrency <1 to 16>` (default 1) runs that many trials at a time on the same model. Trials start in the fixed rotation order and records are appended as they finish. `comb-hook`, `comb-jev`, `comb-ranked` and `comb-preload` never run more than 4 at once. Ctrl-C stops every host and removes every temp folder. A resumed run must use the same value. More at once can hit your account's rate limit, and durations measured side by side are not comparable with serial ones (SPEC Amendment 6).
- `--typesafe-key-file <path>` names a file with your TypeSafe API key on one line, for the `comb-jev` and `comb-preload` arms. `--typesafe-base-url <url>` points the hint at another System One server (https, or loopback). The key is copied into the arm's own folder with mode 0600 and is never printed or written to a record, transcript or `run.json`.
- `--suite <dir|v1|v2>` picks the suite: a folder, or `v1` or `v2` for the suites that ship in `bench/suite` (default `v1`; write `./v2` for a local folder of that name). `run.json` and the report name the suite that ran (SPEC Amendment 7).
- `--split` defaults to `test`, the only split that counts in a published table. `dev` exists for building the harness.

## Sign-in

Each arm runs in a fresh config directory, so the host cannot reuse your normal login. Give it one on purpose:

- Claude Code: set `CLAUDE_CODE_OAUTH_TOKEN`, `ANTHROPIC_API_KEY` or `ANTHROPIC_AUTH_TOKEN` in the environment of the command.
- Codex: pass `--codex-auth-file <path>`. The file is copied read-only into each arm's own `CODEX_HOME`. `OPENAI_API_KEY` or `CODEX_API_KEY` also works.
- Another sign-in method: `THEHIVECOMB_BENCH_ENV=NAME1,NAME2` forwards those environment variables, and `--skip-auth-check` skips the sign-in check.

## What it costs

Each live trial uses one short planning turn on your host account. Your model provider may charge for it. The dry run prints the call count: tasks x trials x arms. The shipped test split is 40 tasks. With all nine arms runnable, three trials is 1,080 trial calls, plus one canary call per arm that runs (9), 1,089 in all. The `comb-jev` and `comb-preload` arms also use TypeSafe routing, which is paid use of your TypeSafe key and is not in that count. An arm that cannot run, such as the Executor arm until its app serves exactly the suite, takes 120 trial calls off. The dry run prints only the trial calls.

## What is isolated

- One run root under the system temp folder holds every arm's `home`, `work`, `vault` and `gateway` folders, never under `--out`. On Claude Code each arm's user settings deny Read (and so Grep and Glob) on every other arm's four folders, and none on its own. Codex arms keep the read-only sandbox, which does not stop a read of another arm's folder (SPEC Amendment 6). Every trial, and every canary, runs in a new empty folder inside the arm's `work` folder, removed when the trial ends.
- Each arm gets its own `HOME`, host config dir and skills dir under the system temp folder, never under `--out`. `~/.claude`, `~/.codex`, `~/.openclaw`, `~/.theangryskills` and port 4791 are not read or written.
- The Executor arm is the one exception to the home rule: Executor keeps its sign-in under the real `$HOME`, so `executor mcp` and the bench's `executor whoami` and `executor skills` probes run there (SPEC Amendment 5). The Claude host still runs in the arm's own home.
- Gateway arms start their own daemon on a free port, with a copy of the suite as the vault, and stop it afterwards.
- The host runs with edits and shell disabled where it allows (Claude: `Bash,Edit,Write,...` are disallowed, `--max-turns 8`; Codex: read-only sandbox, no approvals).
- Arm homes and work folders are made under the system temp folder, never under `--out`, and removed when the run ends or on Ctrl-C. Records and transcripts stay. `--out` must be new or empty. Each arm first runs a canary that names one skill, and an arm whose load cannot be seen is `not_run`; a resumed run does not repeat the canary for an arm that already has trials. Codex needs `--model`.
- Nothing is installed from the network. No launchd jobs.

## The arms

| Arm | What the agent gets |
| --- | --- |
| native | the skills in the host's own skills folder |
| native-index | native plus a CLAUDE.md or AGENTS.md index of name and description |
| comb | the TheHiveComb gateway over MCP and the router skill, no prompt hook |
| comb-hook | comb plus the prompt hook installed by `thehivecomb init` |
| comb-jev | comb-hook with the gateway hint answered by TypeSafe Jev (`jev-latest`), from a private copy of the key named by `--typesafe-key-file`; `not_run` without it |
| comb-ranked | comb-hook plus a usage history seeded from the dev split only (6 loads of each dev target, 2 to 5 of each skill no task targets, over the past 30 days), so the gateway's use ranking has something to act on; Claude Code only (SPEC Amendment 7) |
| comb-preload | comb-hook that, when a Jev-only router is confident (p_fit and p_pick both at least 0.7), also puts the chosen skill's SKILL.md (cut at 8000 characters) in the hook's output; the same as comb-hook below that bar, and on a TypeSafe error. Needs `--typesafe-key-file`; Claude Code only (SPEC Amendment 8) |
| executor | Executor's own `executor mcp` server and its own instructions, Claude Code only; its `call`, `execute` and `resume` tools are blocked. `not_run` until the app named by `--executor-app` (default `theangryskills-vault`) serves exactly the suite's skills; the bench never deploys or changes anything on executor.sh |
| skillrouter | SkillRouter over stdio, with the vendor's own instruction line |

An arm that cannot run is reported `not_run` with the reason, never dropped. comb-hook on Codex is `not_run`: Codex runs a prompt hook only after you trust it in `/hooks`, which a headless run cannot do.

## What is in a run directory

- `run.json`: suite, host, arms, trials, concurrency, versions, the command.
- `tasks.jsonl`: the task copy used.
- `records.jsonl`: one line per trial, `{suite, task, split, host, host_version, model, arm, trial, loaded, first_load, answer_chars, duration_ms, tool_calls, exit, error, error_class, miss_cause, tokens}`; `miss_cause` is `no_search`, `not_surfaced`, `surfaced_not_loaded` or `wrong_load` on a miss and null otherwise.
- `transcripts/<arm>/<task>.<trial>.jsonl`: the raw host output per trial.
- `report.md` and `report.json`, written by `bench report`.

## Reading the report

A skill counts as loaded only when its SKILL.md body shows up in a tool result in the transcript. Naming a skill, or seeing its description in an index, is not a load.

Per arm, test split only:

1. Right skill loaded: tasks with a target where the target was loaded.
2. Clean miss: tasks with no target where nothing was loaded.
3. Wrong load: a non-target skill loaded on a task with a target.
4. Median duration and tool calls.

Rates read `k/n (p%) [low to high]`, a Wilson 95% interval. The report calls one arm better than another only when the intervals do not overlap. Trials with an infrastructure error (the host could not start, was signed out or rate limited, lost an MCP server, ended with no result, took under the 1000 ms turn-time floor, or made no host turn, including a hang that timed out) are left out of the rates and counted per arm, so check that column before trusting a gap. A timeout, max turns or host error after the agent used a tool stays in the rates and is counted as an outcome ending. The report also shows why each target was missed, how many tasks agree across trials, median tokens when the host reports them, and a fixed block of what it does not measure (SPEC Amendment 2). Every number is recomputed from `records.jsonl`, so you can check it by hand.

## What is not verified

The test suite drives the whole CLI against scripted stand-ins for Claude Code and Codex. One private shakedown has run on a real Claude Code host (dev split, 6 tasks, one trial, arms native, native-index, comb and comb-hook): the stream formats for tool calls, MCP status, usage and Skill-tool loads parsed as the code expects. Codex, the SkillRouter setup and MCP approval under `codex exec` are still written from documentation and need a first real run. The `comb-ranked` arm and the `--suite v1|v2` names are tested against the real gateway and scripted stand-ins only. The concurrency, isolation rules and the `comb-jev` arm are tested against scripted stand-ins and a local TypeSafe stand-in only: no real host run, no Codex run and no real TypeSafe call has used them. The Executor arm is built from the real `executor mcp` tool list and result shapes, but no real trial has run on it, and it needs an Executor app that serves exactly the suite: on the machine it was built on, the default app serves 227 other skills, so the fairness check keeps the arm `not_run`. Treat the first published table as a shakedown.

For a cross-run report, read-only Luna task pilot and offline pre-roll, scale and learning experiments, see [native skill comparisons](evolution/README.md).

## Other benchmark guides

- [Claude Code skill-trigger results](skill-trigger/README.md) and [OpenClaw skill-trigger results](skill-trigger-openclaw/README.md): historical host trials.
- [Jev-only router](jev-router/README.md): routing without an agent turn.
- [Offline outcome pilot](outcomes/README.md) and [v3 native harness suite](outcomes/v3/README.md): artifact outcomes and the offline suite.
- [Suite v2 design](suite/v2/README.md): the harder discovery suite.

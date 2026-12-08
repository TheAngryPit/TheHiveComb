# `thehivecomb bench`: specification and pre-registration

Written 8 Dec 2026, before any result. The metrics, arms and fairness rules below are fixed before the first run. A change to them is a new suite version, never an edit to this one.

## Question

When a person asks a coding agent for something and never mentions skills, does the agent find and load the right skill, and does it stay away from skills when none fits? Compared across ways of giving the agent the same skills.

## What a user runs

```
thehivecomb bench doctor                      # which hosts and arms can run here, and why not
thehivecomb bench run --host claude --arms native,comb,comb-hook --trials 3 --dry-run   # plan and call count, nothing run
thehivecomb bench run --host claude --arms all --trials 3                               # runs on the user's own host account
thehivecomb bench report <run-dir>            # markdown table + JSON, recomputed from raw records
```

- Runs on the user's own host login (Claude Code, Codex). Nothing paid is called by TheHiveComb itself; the host's own model use is the cost, shown in the dry run as a call count.
- Every run is isolated: each arm gets a fresh `HOME`, host config dir and skills dir under the run directory. The user's real `~/.claude`, `~/.codex`, `~/.openclaw`, `~/.theangryskills` and port 4791 are never read or written. No launchd jobs.
- A run is resumable: records are appended per trial, so a stopped run continues where it stopped.

## Suite v1 (shipped in the repo, MIT)

- `bench/suite/v1/skills/<name>/SKILL.md`: a fixed vault of 40 to 60 skills written for the suite under MIT, realistic in size and wording, covering ordinary developer work (reviews, releases, migrations, incident notes, docs, data fixes) with deliberate near-neighbours so the right choice is not trivial.
- `bench/suite/v1/tasks.jsonl`: one object per task, `{ "id", "prompt", "target": "<skill name>" | null, "split": "dev" | "test" }`. Prompts never name a skill, a vault or the word "skill". At least 25% of tasks have `target: null`. Only `test` tasks count in published numbers; `dev` tasks exist for building the harness.
- Every task is planning-only: the agent is told the request and nothing else, in the host's normal non-interactive mode, with edits and shell disabled where the host allows, so a trial costs one short agent turn.

## Arms

Each arm gives the agent the same suite skills through one product, set up the way that product's own docs say, with no extra instructions written by us.

| Arm | Setup |
| --- | --- |
| `native` | Skills copied into the host's own skills folder (`$HOME/.claude/skills`, Codex's skills folder). The incumbent and the real control. |
| `native-index` | `native` plus an `AGENTS.md` / `CLAUDE.md` index listing each skill's name and description (the documented "index file" pattern). |
| `comb` | TheHiveComb gateway over MCP (`search`, `load`), router skill, **no** prompt hook. |
| `comb-hook` | `comb` plus the prompt hook as installed by `thehivecomb init` (fixed reminder; no TypeSafe key). |
| `executor` | Executor in local mode serving the same skills through its `skills` tool. Runs only if `executor` is installed; `doctor` says how. |
| `skillrouter` | SkillRouter (MIT, local lexical) over stdio with the same skills. Runs only if its binary is installed; `doctor` says how. |

An arm that cannot run is reported as `not_run` with the reason, never silently dropped. Arms that need a download are never installed by the bench; `doctor` prints the vendor's own install command for the user to run.

## Measurement

- **Loaded**: the trial loaded a skill if the host transcript (or the gateway's own log for MCP arms) shows a tool call that returned that skill's `SKILL.md` body. Naming a skill in prose is not a load.
- Per trial record: `{ suite, task, split, host, host_version, model, arm, trial, loaded: [names], first_load, answer_chars, duration_ms, tool_calls, exit, error }`, plus the raw transcript saved beside it.
- Metrics, per arm, `test` split only:
  1. **Right skill loaded**: tasks with a target where the target was loaded.
  2. **Clean miss**: tasks with `target: null` where nothing was loaded.
  3. **Wrong load**: a non-target skill loaded on a task with a target.
  4. Median duration and tool calls per trial.
- Each rate is reported as `k/n (p%)` with a Wilson 95% interval. Arms are compared on the same tasks and trials; a difference is called only when the intervals do not overlap.

## Fairness rules

- Same skills, same prompts, same host version, same model and the same trial count for every arm in a run.
- No arm gets wording tuned on the `test` split. Our own arms get no instructions beyond what `thehivecomb init` installs for every user.
- Every arm that ran is published, including the ones we lose. Raw records and transcripts ship with any published table.
- The report states the host and model versions, the date, the suite version and the exact command, so anyone can rerun it.

## Not in v1

OpenClaw and Hermes hosts, the TypeSafe model hint (paid, opt-in), task success beyond the load, Composio and other tool gateways (they serve tools, not skills; a labelled "skills wrapped as tools" arm can come later).

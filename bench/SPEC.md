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

- `bench/suite/v1/skills/<name>/SKILL.md`: a fixed vault of 40 to 60 skills (40 to 100 since Amendment 7) written for the suite under MIT, realistic in size and wording, covering ordinary developer work (reviews, releases, migrations, incident notes, docs, data fixes) with deliberate near-neighbours so the right choice is not trivial.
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
| `comb-jev` | `comb-hook` with the gateway's own hint answered by TypeSafe Jev (Amendment 6). Needs `--typesafe-key-file`; without it the arm is `not_run` and says so. |
| `comb-ranked` | `comb-hook` with a usage history seeded from the suite's dev split, so the gateway's use ranking has something to act on (Amendment 7). Claude Code only. |
| `executor` | Executor's own MCP server (`executor mcp`, stdio) serving the same skills through its `skills` tool, on Claude Code only. Runs only if `executor` is installed, signed in, and its app serves exactly the suite (Amendment 5); `doctor` says which. |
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

OpenClaw and Hermes hosts, task success beyond the load, Composio and other tool gateways (they serve tools, not skills; a labelled "skills wrapped as tools" arm can come later).

## Amendment 1 (8 Dec 2026, before any published result)

A non-author review found the harness could publish a wrong or unfair number. These rules replace the matching text above; no result existed when they were written.

- **Errors.** A trial ends in an `outcome` (timeout, max turns, a host error after the agent used a tool) or an `infrastructure` error (host would not start, signed out, rate limited, an MCP server not connected, no result event). Records carry `error_class`. Outcome trials stay in n with what they loaded. Infrastructure trials are never counted and `--retry-errors` redoes only them. A run with an infrastructure error is not finished. The report calls no difference while any arm has infrastructure errors or the arms have unequal n.
- **Positive control.** Before trials each arm runs one canary that names a suite skill and asks for its first step. If the load is not seen, the arm is `not_run` with `load not observable on this host`. Per trial, the host's reported MCP server status is read, and a server that is not connected is an infrastructure error. Loads are also detected in `grep -n` / `rg -n` output and in a body read across two adjacent pages.
- **Isolation.** Each arm's work directory is made with mkdtemp under the system temp folder, outside `--out` and the arm home. Claude runs with `--setting-sources user`. A preflight walks from the work directory to `/` and refuses on CLAUDE.md, AGENTS.md, .claude, .codex, .mcp.json or .git. Arm homes, with any copied Codex auth file, live outside `--out` and are removed on exit, SIGINT and SIGTERM after the host process has exited. `--out` must be new or empty.
- **SkillRouter.** It runs with the vendor's own instruction line, as built. That line scopes routing to design, copy, SEO, accessibility, performance and motion work, which is narrower than this suite, so the report quotes the line and never calls a difference between a comb arm and SkillRouter.
- **Executor.** `not_run`, reason `skills-tool path not built`. The `--executor-app` and `--executor-host` flags are removed.
- **Version and model.** A run needs a readable host version and a known model. Codex needs `--model`. If Claude Code reports no model and none is given, the run stops before trials.

## Amendment 2 (8 Dec 2026, before any published result)

A second review against the benchmark checklist left four questions open: the limiter, limits, spread and whether the number matters. These rules add to Amendment 1; no result existed when they were written.

- **Limiter.** Every trial on a task with a target that did not load the target carries one `miss_cause`, read from the transcript by one function for every arm, in this order. `wrong_load`: another skill was loaded. `surfaced_not_loaded`: the arm lists its skills in the agent's context (the native arms), or a tool result names the target, and the target was never loaded. `not_surfaced`: the agent called the arm's skill server and no result named the target. `no_search`: no call to the skill server at all. Trials with an infrastructure error, with no target, or that loaded the target carry none. The report counts causes per arm.
- **Limits.** A trial is an infrastructure error, never an outcome, when it took less than `minPlausibleTurnMs` (1000 ms) or made no host turn (Claude: no assistant event; Codex: no message, reasoning or tool item). 1000 ms is a lower bound, not a typical time: one request to a hosted model needs a network round trip, queueing and at least one decoded token, and the host's own process start comes on top, so no real trial can finish under it. It was reasoned, not measured, because measuring needs paid calls. A host that really is faster would show as infrastructure errors in the report, never as a silent number. `--min-turn-ms` lowers the floor so stand-in hosts can run; the value is recorded in `run.json`, the report states it, and a run with a lowered floor says it is not publishable. A timeout after at least one host turn stays an outcome, as in Amendment 1; a timeout with no host turn is an infrastructure error (Amendment 3).
- **Spread.** The report states the trials per task. With more than one, it states per arm the number of tasks where every counted trial agrees (a trial agrees with another when both hit, or both miss: the target loaded, or on a no-target task nothing loaded). With one trial per task it says run-to-run noise is not measured. Intervals are unchanged and still treat trials as independent.
- **Relevance.** The report carries a fixed block, "What this does not measure": task success, token cost, hosts other than the one run, and each `not_run` arm with its reason. It reports the median input plus output tokens per trial when the host's stream carries usage (Claude `result.usage`, Codex `turn.completed.usage`), and says "not reported by host" when it does not.

## Amendment 3 (8 Dec 2026, before any published result)

A third review found four ways the harness could still put a wrong number in a published table. These rules replace the matching text above; no result existed when they were written.

- **Tokens.** Amendment 2's "input plus output" is wrong for Claude, whose `result.usage` reports cache writes (`cache_creation_input_tokens`) and cache reads (`cache_read_input_tokens`) apart from `input_tokens`. The reported token count is input, output, cache writes and cache reads added together, labelled "total tokens incl. cache". Codex's `input_tokens` already includes its cached input, so its count is input plus output as before. The column reads "Median tokens (total incl. cache)".
- **SkillRouter.** Amendment 1 withheld differences only between SkillRouter and the comb arms. Its line scopes it to design, copy, SEO, accessibility, performance and motion work, so no comparison with any arm is like for like. The report calls no difference for any pair that includes it, and its own rates and intervals are still published.
- **Hung host.** A trial with no host turn is an infrastructure error even when it timed out, because a host that emitted nothing says nothing about the arm and would otherwise count as a clean miss. The no-turn test runs before the timeout test. A timeout after at least one host turn stays an outcome.
- **Resume.** The canary is a positive control run once per arm, before its first trial. A resumed run does not run it again for an arm that already has recorded trials, and an arm with recorded trials is never changed to `not_run`: if its setup fails on resume, the arm keeps its status, the run stays unfinished, and the report shows its records. The report lists every arm that has records, whatever `run.json` says, which is what "every arm that ran is published" requires.

## Amendment 4 (8 Dec 2026, before any published result)

A real-host shakedown (comb 0/4, comb-hook 1/4, native 3/4, native-index 4/4) could not say whether the comb-hook arm's prompt hook had fired, because the stream did not show it. This rule adds one observation and changes no rate.

- **Hook events.** Claude trials pass `--include-hook-events` (Claude Code 2.1.339 `--help`: it adds hook lifecycle events to the stream-json output). Each record carries `hook_fired`: true when the stream has a `system` event with subtype `hook_started` or `hook_response`, false when a Claude stream has none, null on Codex, which emits no hook events. The report shows `hook_fired` per arm as fired/trials over counted trials, or "not reported by host" when every counted trial is null. The text a hook injected stays in the raw transcript only: it is not copied into the record and is not read as something a tool returned, so it cannot count as a load.

## Amendment 5 (9 Dec 2026, before any published result)

Amendment 1 left the Executor arm `not_run` because its `skills` tool path was not built. It is built now. This replaces the Executor lines of Amendment 1 and the arms table; no result existed when it was written.

- **Setup.** The arm registers Executor's own server, `executor mcp` over stdio, in the arm's isolated Claude config, the way a user would with `claude mcp add executor -- executor mcp`. Its tools are `skills`, `search`, `describe`, `call`, `execute` and `resume`. Trials allow the server and block `call`, `execute` and `resume`, so a turn can look for and read skills and cannot run anything through Executor. Claude Code only: Codex has no per-tool block on the command line, so on Codex the arm is `not_run` and says so.
- **Framing.** Executor's own server instructions are the only steering, and Claude Code shows them to the agent itself. The arm writes no `CLAUDE.md` or `AGENTS.md` and none of the comb's instructions, as for SkillRouter's vendor line in Amendment 1.
- **Home.** Executor keeps its sign-in, and downloads its runtime on first start, under the real `$HOME`. Its server and the bench's two probes (`executor whoami`, `executor skills --app <slug>`) therefore run with the real `$HOME`, `PATH`, `EXECUTOR_*` variables and any names listed in `THEHIVECOMB_BENCH_ENV`. The Claude Code host itself stays in the arm's isolated home. The bench never reads Executor's credential files; Executor does that itself.
- **Availability.** `not_run` with the reason, and where it helps the command to run: `executor is not installed` with `npm i -g executor@beta` (the vendor's own install command; the bench installs nothing); `executor is not signed in` with `executor login`, when `executor whoami` fails; `could not list the skills of the Executor app <slug>` when the app is not visible to that sign-in.
- **Fairness check, before any trial.** The set of skill names the Executor app serves must equal the suite's skill set. If it does not, the arm is `not_run` and the reason lists the names missing from Executor and the names extra in Executor (ten each at most, then a count). The suite is the control, so an Executor app that serves a different set would measure a different corpus. The bench never deploys, uploads or changes anything on executor.sh: the owner serves the suite in an Executor app of their own and names it with `--executor-app <slug>` (default `theangryskills-vault`). On the machine this was built on, the default app serves the owner's 227 real skills and the suite has 50 others, so the arm stays `not_run` until a bench app exists.
- **Loads.** A load is read from Executor's real tool calls in the Claude Code stream: a `mcp__executor__skills` call with `app` and `name` returns the skill's `SKILL.md` text in a JSON result, which the same body match as every other arm reads. A bare list call is not a load. `miss_cause` and the canary work as for the other arms, with `mcp__executor__` as the arm's skill server.
- **Not yet verified.** The arm is built from `executor mcp`'s real tool list and result shapes, and its tests run against a scripted stand-in. No real trial has run on it.

## Amendment 6 (9 Dec 2026, before any published result)

A run is meant to put 8 to 10 trials on one model at a time, so no arm may be able to see another arm's files while they run side by side, and a miss may be blamed only on what the arm itself showed. These rules replace the matching text above, in particular Amendment 1's isolation paragraph and the "surfaced" clause of Amendment 2; no result existed when they were written.

- **One run root.** Every arm's folders live in one directory made with mkdtemp under the system temp folder, `thehivecomb-bench-arms-*`, outside `--out`: `<arm>/home` (host config), `<arm>/work`, `<arm>/vault` (its skill copy) and `<arm>/gateway`. It is removed on exit, SIGINT and SIGTERM.
- **Arms cannot see each other (Claude Code).** Each arm's user settings, `<arm>/home/.claude/settings.json`, carry `permissions.deny` with `Read(//<absolute path>/**)` for the four folders of every other arm in the run, and none for its own. Claude Code applies a Read deny rule to Grep and Glob as well, and trials already run with `--setting-sources user`, so these settings are the ones in force. Codex has no per-path read rule on its command line: its arms keep `--sandbox read-only` and their own `CODEX_HOME`, which does not stop a Codex agent from reading another arm's folder. The miss-cause rule below means such a read cannot count as the arm surfacing the skill, but Codex isolation is weaker than Claude's, and it is not verified on a real Codex host.
- **A fresh work folder per trial.** Each trial, and each canary, runs in a new empty directory made inside the arm's own `<arm>/work` and removed when the trial ends. Two trials of one arm never share a working directory, so nothing one trial writes can be seen by the next. The Amendment 1 preflight (no CLAUDE.md, AGENTS.md, .claude, .codex, .mcp.json or .git between the work folder and `/`) runs once on `<arm>/work`.
- **Miss cause reads only the arm's own channel.** The target counts as surfaced only when the arm lists its skills in the agent's context (the native arms) or the output of a call to the arm's own MCP server (`mcp__<server>__*`) names it. A Grep, Glob, shell or file-read output that happens to show the name is the agent searching the machine, not the arm showing the skill, and does not count. Order and the other causes are unchanged: `wrong_load`, `surfaced_not_loaded`, then `not_surfaced` when the arm's server was called and did not show the target, else `no_search`.
- **`--concurrency <1 to 16>`, default 1.** The same model runs that many trials at a time. Trials start in the order of the fixed rotation (`trialOrder`); records are appended as trials finish, so the order of lines in `records.jsonl` is completion order, and the `[k/N]` progress line counts completions. `--max-trials`, resume and `--retry-errors` work as before and each planned trial is recorded once. `comb-hook` and `comb-jev` run at most 4 trials at a time whatever `--concurrency` says: the gateway answers 4 hints at once per harness token, and the cap keeps the arm inside that. SIGINT and SIGTERM stop every running host process, wait for them, remove the run root and exit 130 or 143; a trial that was stopped leaves no record. `run.json` records `concurrency`, and resuming a run with a different value is refused, because durations measured side by side are not comparable with serial ones. Durations under concurrency include whatever queueing the host account adds, and the rate limit of that account is the user's to watch: a rate limit shows as an infrastructure error, as before.
- **Executor's setup differs, and the report says so.** When the Executor arm ran, "What this does not measure" adds one line: Claude Code defers Executor's `skills` and `describe` tools behind tool search, while the comb arms' tools load upfront (`anthropic/alwaysLoad`), and the arm blocks Executor's `call`, `execute` and `resume` tools, which Executor's built-in skills point agents at. Executor's numbers carry both differences.
- **New arm `comb-jev`.** It is `comb-hook` plus the gateway hint answered by TypeSafe Jev: it writes `<arm>/gateway/hint.json` with `provider: "typesafe"`, `model: "jev-latest"` and a `key_file` that points at a private copy (mode 0600) of the operator's key in the same folder, and the installed prompt hook then asks the gateway, which asks TypeSafe, as `thehivecomb init` does for a user who has set a key. `--typesafe-key-file <path>` names the operator's key file; without it the arm is `not_run` with a reason that names the flag. `--typesafe-base-url <url>` points the hint at another System One server (an https origin, or a loopback one) and exists so tests can use a local stand-in. The key is never printed, logged, or written to `run.json`, a record or a transcript, and the arm's own Claude settings deny it Read of its key copy. It is the one arm that calls a paid model besides the host: each trial's prompt goes to TypeSafe as the hint request, which the dry run does not count, and it is on Claude Code only for the reason `comb-hook` is. `--arms all` includes it, and the report counts it like any arm.
- **Not yet verified.** The tests run the real gateway, hook and hint path against a local TypeSafe stand-in and the scripted hosts. No real host, real Codex run or real TypeSafe call has run any of this.

## Amendment 7 (10 Dec 2026, before any result)

The gateway ranks what it lists and what a search ties on by how often each skill was loaded recently (`src/gateway/usage-scores.ts`, `usage-snapshots.ts`, `src/vault/usage-rank.ts`). Every comb arm above starts an empty usage history, so that ranking never acts in them. This adds one arm that gives it something to act on, and a way to choose the suite. No result existed when it was written.

- **New arm `comb-ranked`.** It is `comb-hook` plus a seeded usage history, written into the arm's own gateway usage store (`<arm>/gateway`) after the gateway starts and before the host is installed or any trial runs. Nothing else differs from `comb-hook`: same tools, router skill, prompt hook, no hint. Claude Code only, for the reason `comb-hook` is. It is `not_run` when the suite has no dev task with a target. `--arms all` includes it and the report counts it like any arm.
- **The recipe, as constants in `src/bench/usage-history.ts`.** The history is a function of the suite and one seed (`20261210`) and nothing else, and the same suite and seed give the same rows.
  - Every skill that some dev task targets gets `loadsPerDevTarget = 6` successful loads (op `load`).
  - Every skill that no task of either split targets, the background, gets between `backgroundLoadsMin = 2` and `backgroundLoadsMax = 5` loads, the count picked by the seeded generator.
  - The window is `historyWindowDays = 30`, ending `newestLoadAgeMs` = 60 minutes before the arm is set up. The window is cut into slots of `loadSlotMs` = 5 minutes. A skill's loads fall one per equal stratum of the window, so they are spread over the month, and no two loads of any skill share a slot, so none is dropped by the gateway's replaced-within-60-seconds rule.
  - All rows are written under one well-formed harness id (`claude-` and 16 hex digits derived from a fixed string) that is never enrolled in the arm's gateway. The arm's own harness has no history, so the gateway falls back to the owner-wide ranking, which counts everyone's loads. Each row carries the hash of the skill's body, so it matches the skill in the vault. Times are stored relative to setup time, so the history always reads as the last 30 days.
  - Size: 6 loads for each dev target plus 2 to 5 for each background skill: 117 rows on v1 (17 dev targets, 4 background skills) and 251 rows on v2 (30 dev targets, 20 background skills). A real-use reading is a handful of loads per skill over a month, with a few skills used more than the rest.
- **Why a dev-only history keeps the test split honest.** The rows name only dev targets and background skills. No test task, test target or test prompt is read, so the arm has no record of any test answer. A skill that only a test task targets gets no load, and it is never in the background. A skill that both a dev task and a test task target does get loads: that is the signal under test, earlier use of a skill predicting later use of it, and it is the only way the history can favour a test target. On v1 no skill is both, so the history favours no test target. On v2, 30 of the 60 test targets are also dev targets and 30 are test-only, and the test-only ones get nothing. A reader of the result should compare the two groups. The ranking can lift a search match by at most 15 percent of its score (the gateway's own cap), so this is a nudge, not an answer key.
- **What it measures.** Whether a usage ranking built from earlier use of the same skills changes whether the agent finds and loads the target, against `comb-hook` with the same hook and an empty history. It is one seeded history on one suite.
- **What it does not measure.** Real use. Real histories come from a person's own work, drift over time and follow no benchmark; this one is made up from a fixed recipe and is the same in every trial. It does not show that a history helps on a user's own skills, and it does not measure the ranking of a harness's own loads, which only start to count once that harness has history of its own. A gap between `comb-ranked` and `comb-hook` is a gap for this recipe on this suite.
- **The suite option.** `--suite` takes a folder, as before, and now also `v1` or `v2`, which name the suites that ship in `bench/suite`. A folder named like `v2` in the working directory is written `./v2`. The suite's name is recorded in `run.json` and shown in the report header, as it was, so a run says which suite it used, and resuming a run against a different suite is refused as before. `thehivecomb bench suite --suite v2` checks a suite against the suite rules.
- **Suite v1 cannot show a gain, and why v2 exists.** On v1, dev tasks and test tasks target different skills: 50 skills, 17 dev targets, 29 test targets with none in common with the dev targets, and 4 skills no task targets. A dev-only history can therefore only boost skills that are not test targets, so on v1 `comb-ranked` can match `comb-hook` or fall below it, and a gain would be surprising. v1 also leaves little room above the arms already near its ceiling. A separate suite, v2, was made to escape that ceiling and to give a history something to rank; its design and its rules are written in `bench/suite/v2/README.md`, by another author, and this amendment does not restate them. `comb-ranked` is meant to be read on v2, with v1 as the check that the history does no harm.
- **Suite size.** The suite rule of 40 to 60 skills was written for v1. v2 keeps v1's 50 skills unchanged and adds 30 lookalikes, which makes 80. The rule now accepts 40 to 100 skills for any suite. The lower bound and every other suite rule are unchanged, and v1 passes as before.
- **Not yet verified.** The tests run the real gateway over HTTP against the scripted host and check the rows, the ranked order of a listing and that the other arms stay empty. No real host run and no paid run has used this arm.

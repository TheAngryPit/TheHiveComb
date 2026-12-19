# Maintainer triage loop

A reporter can add a second bug after the first fix lands. Keep that evidence visible without asking the reporter to start over. The GitHub workflow manages labels. An optional private review job checks for changes, including replies on closed issues, merged PRs and published releases. Neither component posts replies, closes issues, merges code or runs a reporter’s commands.

## Enable intake in another repository

1. Copy this directory and [triage.yml](../workflows/triage.yml) to the same paths. Review the workflow before merging. Allow GitHub Actions to read contents and write issues. The workflow loads the default branch with checkout credentials disabled.
2. Create any missing labels from the table. Use the existing GitHub labels `bug`, `enhancement` and `wontfix`. Review the title prefixes in `intake.mjs` if your issue forms use different names.
3. Run `node --test .github/triage/*.test.mjs` on Node 26 in CI. After merge, run **Issue triage intake** manually to reconcile the backlog. This applies labels to existing open issues.

| Label | Who sets it |
| --- | --- |
| `needs-triage` | Intake queues open issues without a state. A reporter reply after the latest `needs-info` also returns here. |
| `needs-info` | A maintainer needs a specific answer. |
| `ready-for-agent` | A maintainer has checked scope, evidence and acceptance criteria. |
| `ready-for-human` | A maintainer needs to act. |
| `wontfix` | A maintainer has decided against the change. |

Intake recognizes `Bug: ` and `Feature: ` title prefixes. A beta report stays uncategorized until reviewed. Conflicting states require a maintainer. The workflow ignores PRs and bot-authored issues. A six-hour sweep recovers missing labels and missed reporter replies. GitHub label changes are separate requests, so check the timeline if a maintainer edits labels during a run. Disable the workflow to pause intake.

## Optional private review

This part runs on your machine for a public GitHub repository. You need Node 26, a signed-in GitHub CLI and a Codex CLI supporting the flags in `loop.mjs` and access to `gpt-6-luna`. Review the prompt and runner first. Public issue text, recent comments, PR descriptions and release notes are sent to Codex for analysis. This consumes model usage. No tester installation or telemetry is involved.

Run only a reviewed copy, separate from a checkout where someone can change branches. Use one private state directory per repository. The following example starts with an empty state and reviews open issues plus the last seven days of activity.

```sh
umask 077
root="$HOME/.local/share/issue-triage"
app="$root/v1/.github/triage"
mkdir -p "$app"
cp .github/triage/{loop.mjs,review.mjs,TRIAGE.md} "$app/"
node "$app/loop.mjs" OWNER/REPO "$root/OWNER-REPO"
```

For a metadata preview without a model call, run `node "$app/review.mjs" OWNER/REPO --state "$root/OWNER-REPO/state.json"`. Schedule the loop command once per repository with a local scheduler. For example, on an OpenClaw gateway with command jobs enabled and both CLIs on its PATH, replace OWNER/REPO and run once:

```sh
argv=$(node -e 'console.log(JSON.stringify(process.argv.slice(1)))' "$(command -v node)" "$app/loop.mjs" OWNER/REPO "$root/OWNER-REPO")
openclaw cron add --name "OWNER-REPO triage" --every 2h --command-argv "$argv" --command-cwd "$root" --timeout-seconds 1200 --no-deliver
```

Check `openclaw cron list` and `openclaw cron runs --id JOB_ID`. Pause with `openclaw cron disable JOB_ID` before updating the installed copy. Other schedulers can run the same Node command.

### Review and recovery

- Read local `report-*.md` files as untrusted drafts. Verify claims against the code, reproduce safely, and decide which replies or changes to make. Reports remain local until you remove them. Each batch sees up to five items, the last 20 comments per issue and excerpts of long fields. Older context and cross-batch duplicates may be missed.
- An empty poll uses GitHub only. Each run processes at most three new batches. Successful reports survive retries. The cursor advances after all batches finish. A failed model call may incur usage on retry. Do not run two schedulers against the same directory.
- Check CLI access and the job history on failure. Retry with the same state directory. A missing item is marked unavailable. An API error or unexpected model tool event stops processing. Keep the pending snapshot and reports together. The runner never executes text from the report.

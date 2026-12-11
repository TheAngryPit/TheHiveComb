# Suite v2

Suite v2 exists because v1 stopped telling arms apart: the best arm already loads the right skill on every v1 test task. v2 keeps the same question and the same task format, and makes the choice of skill harder without making it unfair.

## Design

Every skill in v2 has a lookalike. The 50 v1 skills are copied unchanged, byte for byte. Thirty new skills are added, each built as the twin of one v1 skill: it shares that skill's vocabulary and surface, but serves a different purpose. A flaky test caused by test code has a twin for CI jobs failing on broken runners. A slow query has a twin for a slow endpoint where the query is not the problem. Each new description ends with a plain "Not for" sentence that names the other job, so a careful reader of the descriptions alone can always tell the two apart.

The prompts are written to be harder than v1. They read like real requests, they are vaguer, and most carry an incidental detail that points at the wrong twin: a test name next to a runner failure, the word "migration" on a change of database engine, a mention of noisy alerts in a request to judge one alert that is firing now. The details are true to the situation and never decide it. What decides it is the job being asked for.

No-target tasks are about a quarter of each split. Some are ordinary questions, and many are near misses: they use a skill's words (CrashLoopBackOff, SLO, source map, retro) but ask for a fact, a definition, a translation or a short message that needs no procedure.

`answer-key.md` gives one line per task: the target, the twin its details point toward, and why the target wins on the descriptions alone. No arm reads it.

## Counts

| | v1 | v2 |
| --- | --- | --- |
| Skills | 50 | 80 (50 from v1, 30 lookalikes) |
| Tasks | 64 | 122 |
| Test tasks | 40 | 81 |
| Dev tasks | 24 | 41 |
| No target, all tasks | 18 (28%) | 32 (26%) |
| No target, test | 11 (28%) | 21 (26%) |
| No target, dev | 7 (29%) | 11 (27%) |

Each of the 30 lookalike pairs has one test task for each side, 60 in all. The dev split has both sides of 15 of the pairs plus 11 no-target tasks, written the same way, so dev and test come from one distribution. The split is 34% dev and 66% test.

## Lookalike pairs

| New skill | Its v1 twin |
| --- | --- |
| debug-ci-runner-failure | debug-flaky-test |
| profile-slow-endpoint | debug-slow-query |
| draft-deprecation-notice | write-release-notes |
| write-migration-guide | check-api-breaking-changes |
| plan-database-cutover | plan-db-migration |
| run-project-retrospective | write-postmortem |
| design-csv-import-feature | clean-messy-csv |
| debug-container-crash | write-dockerfile |
| evaluate-technology-options | write-architecture-decision-record |
| internationalize-ui | fix-timezone-bugs |
| design-oncall-rotation | write-oncall-handoff |
| tighten-typescript-strictness | convert-module-to-typescript |
| write-data-purge-job | write-sql-backfill |
| tune-noisy-alerts | triage-alert |
| automate-manual-ops-task | write-operations-runbook |
| respond-to-review-comments | review-pull-request |
| run-threat-model | review-security-diff |
| triage-dependency-vulnerability | upgrade-major-dependency |
| write-integration-tests | write-unit-tests |
| split-large-pull-request | write-pr-description |
| set-up-release-automation | cut-release |
| write-customer-incident-email | draft-status-page-update |
| write-contributing-guide | write-project-readme |
| write-error-messages | edit-prose-for-clarity |
| analyze-ab-test | write-analytics-sql |
| symbolicate-crash-report | analyze-stack-trace |
| define-slos | add-observability |
| rotate-leaked-credential | manage-env-secrets |
| break-down-epic | estimate-task |
| clean-up-feature-flags | plan-feature-flag-rollout |

## How v2 differs from v1

- Every v1 skill now has a twin, where v1 had only a few near neighbours.
- Prompts carry misleading but true details, and v1's prompts mostly did not.
- Near-miss no-target tasks replace most of v1's plainly unrelated ones.
- v2 has 80 skills. The suite check in `src/bench/suite.ts` still applies the pre-registered v1 size rule of 40 to 60, so `thehivecomb bench suite --suite bench/suite/v2` reports that one problem and exits 1. `bench run` prints it as a warning and runs. Every other v1 rule (no-target share per split, prompts that never name a skill, a vault or the product) passes. Whether v2 changes the size rule is a decision for the pre-registration, not for this folder.

## Checking it

`tests/bench-suite-v2.test.ts` loads v2 through the shipped loader and fails if any v1 skill changed, if the new skills are not exactly the 30 twins above, if a pair lacks a test task on either side, or if the suite breaks any rule other than the size rule.

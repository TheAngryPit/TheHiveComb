---
name: set-up-ci-pipeline
description: "Create a continuous integration pipeline for a repository from scratch: install, lint, test, build, with caching and a required check on pull requests. Use when a project has no CI or CI is a hand-run script."
license: MIT
---

# Set up ci pipeline

## Steps

1. Write down the commands a developer runs locally to check the project.
2. Create the workflow so it runs those same commands on pull requests and on main.
3. Pin the runtime version and cache dependencies by lockfile hash.
4. Make the job fail on any warning you care about and upload test reports.
5. Mark the check as required in the branch rules and test it with a deliberately failing change.

## Watch for

- CI that differs from the local command will disagree with it.
- Never print secrets in logs.

---
name: set-up-release-automation
description: "Automate releases so version numbers, changelogs, tags and publishing come from merged pull requests without manual steps: conventional commits or labels, a release pull request, and CI publishing with a scoped token. Use when releasing is a manual chore that people skip or get wrong. Not for shipping one version by hand today."
license: MIT
---

# Set up release automation

## Steps

1. Pick the rule that decides the next version: conventional commits, labels or changeset files.
2. Choose a tool that fits the repository, such as release-please, changesets or semantic-release.
3. Configure CI to open a release pull request and to publish when it merges, with a narrowly scoped token.
4. Generate the changelog from the same data as the version.
5. Do a dry run, then a real release, and document how to skip or override one.

## Watch for

- Publishing from a laptop is what you are removing. Do not leave it as a silent fallback.
- Protect the publish token: only the release job on the main branch may read it.

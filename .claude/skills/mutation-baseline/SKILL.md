---
name: mutation-baseline
description: Baseline a server class or a UI source file. Run mutation testing on the whole of it against the whole suite and record its survivors as its GitHub issue. Use when the user asks to baseline a class or a file.
argument-hint: "[class name, e.g. NotificationService, or UI file, e.g. ui/src/app/pages/traces/traces.ts]"
metadata:
  internal: true
---

# Mutation baseline

A **baseline** is the surviving mutants of one server class or one UI source
file, recorded as the GitHub issue `Mutation baseline: <target>`. The target
is the class name, or the file's path from the repository root
(`ui/src/app/…`). ADR-0047 has the reasons, and ADR-0043 what differs for the
UI.

## 1. Run

- **A server class**: launch the `mutation-tester` agent in the background
  and in its own worktree (`isolation: "worktree"`), asking for a **baseline
  run** of the class. The run reads compiled classes for as long as it takes,
  most of an hour for a class whose mutants stall delivery, and the worktree
  keeps this checkout free for other work. It baselines the committed code.
- **A UI file**: launch the `ui-mutation-tester` agent, asking it to
  **baseline** the file. The run takes about a minute and works on its own
  copy of `ui/`, so it runs in this checkout and baselines the working tree
  as it stands.

Done when the agent replies with an issue body (a `Mutating:` line, `## Gaps`
and `## Accepted`). When it replies with the script's message for a run that
stopped, relay that message and finish.

## 2. File

Save the agent's reply, up to its rule of dashes and unchanged, as the issue
body. Find the target's issue, the one whose title is exactly this:

```sh
gh issue list --state all --label mutation-baseline --search '"Mutation baseline: <target>" in:title' --json number,state,title
```

- No issue: `gh issue create --title "Mutation baseline: <target>" --label mutation-baseline --body-file <file>`
- An issue, open or closed: `gh issue edit <number> --body-file <file>`

Add no triage label: the maintainer adds `ready-for-agent` to have the
target worked. Then match the issue's state to its `## Gaps`: close it when the
heading holds `None.`, reopen it when it lists a mutant.

Done when the issue's body is the agent's reply and its state matches its
`## Gaps`.

## 3. Report

Give the user the issue link, how many mutants sit under each heading, and
what the agent wrote below its rule of dashes.

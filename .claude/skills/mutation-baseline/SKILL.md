---
name: mutation-baseline
description: Baseline a server class. Run mutation testing on the whole class against the whole suite and record its survivors as the class's GitHub issue. Use when the user asks to baseline a class.
argument-hint: "[class name, e.g. NotificationService]"
metadata:
  internal: true
---

# Mutation baseline

A **baseline** is one server class's surviving mutants, recorded as the
GitHub issue `Mutation baseline: <ClassName>`. ADR-0047 has the reasons.

## 1. Run

Launch the `mutation-tester` agent in the background and in its own worktree
(`isolation: "worktree"`), asking for a **baseline run** of the class. The
run reads compiled classes for as long as it takes, most of an hour for a
class whose mutants stall delivery, and the worktree keeps this checkout free
for other work. It baselines the committed code.

Done when the agent replies with an issue body (a `Mutating:` line, `## Gaps`
and `## Accepted`). When it replies with the script's message for a run that
stopped, relay that message and finish.

## 2. File

Save the agent's reply, up to its rule of dashes and unchanged, as the issue
body. Find the class's issue:

```sh
gh issue list --state all --label mutation-baseline --search '"Mutation baseline: <ClassName>" in:title' --json number,state
```

- No issue: `gh issue create --title "Mutation baseline: <ClassName>" --label mutation-baseline --body-file <file>`
- An issue, open or closed: `gh issue edit <number> --body-file <file>`

Add no triage label: the maintainer adds `ready-for-agent` to have the class
worked. Then match the issue's state to its `## Gaps`: close it when the
heading holds `None.`, reopen it when it lists a mutant.

Done when the issue's body is the agent's reply and its state matches its
`## Gaps`.

## 3. Report

Give the user the issue link, how many mutants sit under each heading, and
what the agent wrote below its rule of dashes.

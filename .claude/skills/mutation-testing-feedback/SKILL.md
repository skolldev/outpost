---
name: mutation-testing-feedback
description: Mutation testing field report. Append this session's verdict on the mutation-tester or ui-mutation-tester run to docs/mutation-testing-feedback.md. Use once you have acted on a mutation report, before opening the PR.
metadata:
  internal: true
---

# Mutation testing feedback

Mutation testing stays in this repo; how it runs is on trial. A server
change run now mutates only the methods the diff touched, and a class's older
survivors live in its baseline issue (ADR-0047). The maintainer reads
`docs/mutation-testing-feedback.md` to decide whether that split works, and
quotes from it in a blog post on mutation testing for agents. Your entry is a
**field report**: what happened in this session, told candidly enough that a
sceptical colleague could act on it. "It cost twenty minutes and caught
nothing" is as valuable as "it caught a real bug"; both shape the verdict.

## 1. Gather the evidence

From this session, collect:

- which side ran (server, ui, or both), which kind of run (change, class,
  baseline), the scope its `Mutating:` line gave, and roughly how long the
  run and the follow-up work took
- how many mutants the report listed, how many you closed with a new test or
  assertion, and how many you handed to the user
- what the closed mutants exposed: a real bug, a missing assertion, a seam
  nobody tested, or nothing that mattered
- the noise: equivalent mutants, mutants on code that should not be tested,
  runs that failed or replayed a cached result
- the scope: a scope wider or narrower than the change deserved, and
  whether a baseline issue saved you a classification or sent you wrong

Done when you can put a number or a concrete example to each bullet that
applies.

## 2. Write the entry

Append to the end of `docs/mutation-testing-feedback.md`. Each entry is a
heading, one sentence, and one paragraph:

```markdown
## 2026-12-03 · server · <branch name>

<One sentence: what the session changed.>

<One paragraph, your opinion: was the extra time worth it, did the tests it
pushed you to write make the codebase better, and what you would change
about how mutation testing is run here. Ground each claim in the evidence
from step 1: the specific mutant, the test it led to, the minutes it cost.>
```

Use today's date, `server`, `ui` or `server + ui`, and the current branch.
Write in the first person.

Done when the entry is in the file and staged with the rest of the change, so
it ships in the same PR.

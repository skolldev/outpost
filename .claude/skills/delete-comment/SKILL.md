---
name: delete-comment
description: Sweep code comments out of part of server/ or ui/. Sort each one into tautology, stale, excuse or decision record, move decisions into ADRs, file issues for excuses, delete them all, and lower the comment baseline. Use when the user runs /delete-comment, asks to remove or audit comments, or when commentRatchet (server) or outpost/no-comments (ui lint) fails because a file gained comments.
argument-hint: "[path under server/ or ui/, e.g. server/src/test/java/dev/outpost/query or ui/src/app/pages/logs]"
metadata:
  internal: true
---

# /delete-comment

Comments are banned in `server/` and `ui/` (ADR-0031). Each side has a baseline listing the comments each file is still allowed. This skill shrinks it.

| | `server/` | `ui/` |
| --- | --- | --- |
| Baseline | `config/comment-baseline.txt` (comment lines per file) | `eslint-suppressions.json` (comments per file, ESLint bulk suppressions) |
| Biggest areas | `sort -rn config/comment-baseline.txt \| head -20` | `pnpm comments count \| head -20` |
| List | `./gradlew -q commentReport -Pfiles=<scope>` | `pnpm comments report <scope>` |
| Delete | `./gradlew -q stripComments -Pfiles=<scope>` | `pnpm comments strip <scope>` |
| Lower baseline | `./gradlew -q updateCommentBaseline` | `pnpm comments:baseline` |
| Quick check | `./gradlew compileJava compileTestJava` | `pnpm lint && npx tsc --noEmit -p tsconfig.app.json && npx tsc --noEmit -p tsconfig.spec.json` |
| Full check | `./gradlew build` in the background (Testcontainers; Docker must be running) | `npx ng test --watch=false`, `npx prettier --check .` |
| Issue label | `java` | `javascript` |

Run each command from its side's directory, with `<scope>` relative to it.

## 0. Pick the scope

Use the argument as the scope: a file or directory. With no argument, pick the directory with the most remaining comments.

Keep a sweep to one package or about 150 comments, so the PR can be reviewed. Never include:

- **`server/src/main/resources/db/migration/`.** Flyway checksums applied migrations, comments included, so editing one breaks every existing installation. Those baseline entries are permanent.
- **`ui/libs/`.** It is spartan's vendored Helm code, rewritten by the `spartan` CLI, and not linted. `ui/public/` is out of scope too. The `ui` tool skips both.

## 1. List the comments

Each line of the report is `path:start-end: text`. Open the code around a comment whenever the text alone doesn't settle its category. Tool directives (`eslint-disable…`, `@ts-expect-error`, `prettier-ignore`, `/// <reference>`) are not comments and never appear.

## 2. Categorise every comment

Give each comment exactly one category:

| Category | Test | Action |
| --- | --- | --- |
| **Tautology** | It restates what the code, a name, a type or a test name already says ("Returns the user", section dividers, `// unique key`, a spec comment that repeats the `it(...)` title). | Delete. |
| **Stale** | It names code, routes, specs, issues or behaviour that no longer exist, or contradicts the code. Grep to confirm, and check cited issues with `gh issue view <n>`. A comment citing a closed issue whose decision an ADR already records is stale. | Delete. If the code is wrong instead, treat it as an excuse. |
| **Excuse** | It justifies a shortcut: "for now", "keep X in sync with Y", "as it always has been", "known imprecision", a constant copied across modules or across `server/` and `ui/`, a wrapper or helper that exists only to get around a test tool, a guard defending against something that never happens, a heuristic standing in for real data. | Delete, and file one issue per distinct problem. |
| **Decision record** | It explains a non-obvious *why* that someone could reasonably reverse without knowing it: a rejected alternative, a performance reason, a protocol or framework quirk, a concurrency or ordering invariant, a product rule. | Capture it, then delete. |

When a comment is both a decision record and an excuse, file the issue and record the decision as it stands today. Two comments that contradict each other mean one is stale: find out which from the code.

Before acting, show the user the tally and the full lists of excuses and stale comments. They're the judgement calls.

## 3. Capture the decision records

- Check `docs/adr/` first (`ls docs/adr`). If an ADR already covers the area, add bullets to it rather than writing a new one. ADR-0033 to ADR-0038 hold the UI's themes: URL state and loading, routes and access, charts, the test harness, the changelog, and issue/trace detail. ADR-0007, 0008, 0009, 0011, 0017, 0018, 0028, 0029 and 0032 have UI sections.
- Otherwise write the next numbered ADR, grouped by theme, not one per comment. Follow the shape of `docs/adr/0026-query-api-conventions.md`: a short context paragraph, `## Decisions` as bold-led bullets stating the decision *and its reason*, and an optional `## Consequences`. Cite the ADRs and issue numbers the comments cited.
- If the "why" fits in a name, rename instead. For example, an empty `catch` whose comment said why it was empty becomes `catch (NoSuchFileException nothingSpooledYet)` in Java. In TypeScript, name the function (`writeLastSeenIfStorageAllows`) and give the block an explicit `return;` so `no-empty` passes. A bare signal read that tracks a dependency in an `effect` gets a name that says what it triggers (`liveTailReconnectKey`).
- If the comment guarded an invariant a test could check ("must match X", "must stay in this order", "otherwise `constructor` matches"), add the test and mention it in the ADR bullet.
- Operator-facing config documentation belongs in the README's configuration table, not in an ADR. How-to guidance for agents belongs in `CLAUDE.md` or `ui/CLAUDE.md`. If either points at a comment you are deleting, repoint it to the ADR.

Verify each fact you write into an ADR against the code (token names, thresholds, which branch handles what). A comment is not proof.

## 4. File issues for the excuses

Follow `docs/agents/issue-tracker.md`. Check `gh issue list --state open` for duplicates first; if one exists, treat the comment as stale and cite the issue in the ADR or the report. For each new issue:

- Labels: `needs-triage` plus the language label from the table.
- Title: the problem, not the comment.
- Body: what the code does, a permalink to the comment on the current `main` commit (`https://github.com/<owner>/<repo>/blob/<sha of origin/main>/<path>#L<n>`) so the deleted text stays findable, why it's a problem, and a suggested fix.

Take line numbers from `git show origin/main:<path>`, not from a working tree you have already edited.

## 5. Delete and lower the baseline

Run the delete command, then the lower-baseline command. `stripComments` and `pnpm comments strip` remove whole-line comments with their lines, trim trailing comments, cut inline block comments out, and collapse the blank lines left behind. The `ui` tool also runs Prettier on each file it touches.

Then review `git diff` for:

- Code whose meaning went with its comment: empty `catch` blocks, bare reads, magic numbers. Rename as in step 3.
- Comments you decided to keep for later. Restore them with `git checkout -p`; they stay inside the baseline.

Run the quick check.

## 6. Verify and report

Run the full check. On `server/`, `commentRatchet` fails if the baseline wasn't lowered. On `ui/`, `pnpm lint` fails with "suppressions left that do not occur anymore" until `pnpm comments:baseline` runs. Report to the user:

- The category counts.
- The new or updated ADRs.
- The issues filed.
- Comment lines removed, and the remaining total: `awk '{s+=$1} END {print s}' config/comment-baseline.txt` on `server/`, the last line of `pnpm comments count` on `ui/`.

Add a changelog entry. A sweep with no behaviour change is `pnpm changelog add --empty` (from `ui/`).

## When the ratchet fails on someone's change

If a file has *more* comments than allowed, apply step 2 to the new comments only, and capture or delete them. On `ui/`, ESLint then reports every comment in that file, not just the new one; `git diff` shows which are new. Don't raise the baseline unless the user explicitly asks. A raise is a hand edit (or `eslint --suppress-rule outpost/no-comments`) that reviewers will see.

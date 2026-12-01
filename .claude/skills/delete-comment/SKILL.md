---
name: delete-comment
description: Sweep code comments out of a part of server/: categorise each one (tautology, stale, excuse, decision record), move decisions into ADRs, file issues for excuses, delete them all, and ratchet the comment baseline down. Use when the user runs /delete-comment, asks to remove or audit comments, or when commentRatchet fails because a file gained comments.
argument-hint: "[path under server/, e.g. src/test/java/dev/outpost/query]"
---

# /delete-comment

Comments are banned in `server/` (ADR-0031). `server/config/comment-baseline.txt` lists the comment lines each file is still allowed. This skill shrinks that file.

## 0. Pick the scope

Use the argument as the scope: a file or directory relative to `server/`. With no argument, pick the directory with the most remaining comment lines:

```bash
cd server && sort -rn config/comment-baseline.txt | head -20
```

Keep a sweep to one package or about 150 comments, so the PR can be reviewed. **Never include `src/main/resources/db/migration/`.** Flyway checksums applied migrations, comments included, so editing one breaks every existing installation. Those baseline entries are permanent.

## 1. List the comments

```bash
cd server && ./gradlew -q commentReport -Pfiles=<scope>
```

Each line is `path:start-end: text`. Open the code around a comment whenever the text alone doesn't settle its category.

## 2. Categorise every comment

Give each comment exactly one category:

| Category | Test | Action |
| --- | --- | --- |
| **Tautology** | It restates what the code, a name, or a type already says ("Returns the user", section dividers, `// unique key`). | Delete. |
| **Stale** | It names code, routes, specs, or behaviour that no longer exist, or contradicts the code. Grep to confirm. | Delete. If the code is wrong instead, treat it as an excuse. |
| **Excuse** | It justifies a shortcut: "for now", "keep X in sync with Y", "as it always has been", "the UI always sends…", a constant copied across modules, a wrapper that exists only for a test, a heuristic standing in for real data. | Delete, and file one issue per distinct problem. |
| **Decision record** | It explains a non-obvious *why* that someone could reasonably reverse without knowing it: a rejected alternative, a performance reason, a protocol quirk, a concurrency or ordering invariant. | Capture it, then delete. |

When a comment is both a decision record and an excuse, file the issue and record the decision as it stands today.

Before acting, show the user the tally and the full lists of excuses and stale comments. They're the judgement calls.

## 3. Capture the decision records

- Check `docs/adr/` first. If an ADR already covers the area, add bullets to its Decisions section rather than writing a new one.
- Otherwise write the next numbered ADR, grouped by theme, not one per comment. Follow the shape of `docs/adr/0026-query-api-conventions.md`: a short context paragraph, `## Decisions` as bold-led bullets stating the decision *and its reason*, and an optional `## Consequences`. Reference existing ADRs and issue numbers the comments cited.
- If the "why" fits in a name, rename instead. For example, an empty `catch` whose comment said why it was empty becomes `catch (NoSuchFileException nothingSpooledYet)`.
- If the comment guarded an invariant a test could check ("must match X", "must stay in this order"), prefer adding the test, and mention it in the ADR bullet.
- Operator-facing config documentation belongs in the README's configuration table, not in an ADR.

## 4. File issues for the excuses

Follow `docs/agents/issue-tracker.md`. Check `gh issue list --state open` for duplicates first; if one exists, treat the comment as stale and cite the issue. For each new issue:

- Labels: `needs-triage` plus the language label (`java`).
- Title: the problem, not the comment.
- Body: what the code does, a permalink to the comment on the current `main` commit (`https://github.com/<owner>/<repo>/blob/<sha>/server/...#L<n>`) so the deleted text stays findable, why it's a problem, and a suggested fix.

## 5. Delete and ratchet

```bash
cd server
./gradlew -q stripComments -Pfiles=<scope>
./gradlew -q updateCommentBaseline
./gradlew compileJava compileTestJava
```

`stripComments` removes whole-line comments with their lines, trims trailing comments, and collapses the blank lines left behind. Then review `git diff` for:

- `catch` blocks that are now empty: give the exception variable an intent-revealing name.
- Comments you decided to keep for later. Restore them with `git checkout -p`; they stay inside the baseline.

## 6. Verify and report

Run `./gradlew build` in the background (Testcontainers; Docker must be running). It runs `commentRatchet`, which fails if the baseline wasn't lowered. Report to the user:

- The category counts.
- The new or updated ADRs.
- The issues filed.
- Comment lines removed, and the remaining total: `awk '{s+=$1} END {print s}' config/comment-baseline.txt`.

## When commentRatchet fails on someone's change

If a file has *more* comment lines than allowed, apply step 2 to the new comments only, and capture or delete them. Don't raise the baseline unless the user explicitly asks; a raise is a hand edit that reviewers will see.

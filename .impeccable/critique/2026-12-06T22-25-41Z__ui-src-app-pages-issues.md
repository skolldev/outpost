---
target: critique on ui/src/app/pages/issues
total_score: 27
max_score: 40
na_heuristics: 
p0_count: 0
p1_count: 3
target_identity: "file:/Users/alex/Documents/repos/outpost/ui/src/app/pages/issues"
timestamp: 2026-12-06T22-25-41Z
slug: ui-src-app-pages-issues
closed: true
---
Method: dual-agent (A: design review · B: detector + overlay)

## Design Health Score: 27/40 (Acceptable, top of band)
| # | Heuristic | Score | Key issue |
|---|---|---|---|
| 1 | Visibility of system status | 3 | No-result search silent to SR (role=status empties, issues.html:37-41); no resolved_at/by on detail |
| 2 | Match system / real world | 3 | "Ignore" understates that new events are dropped |
| 3 | User control & freedom | 3 | Undo only in a 10 s toast; no undo key |
| 4 | Consistency & standards | 3 | Symbolication alert repaints destructive variant as warn; per-row "resolved" badge on Resolved tab |
| 5 | Error prevention | 2 | `i` ignores (drops future events) on one key, no confirm (issue-detail.ts:198-200) |
| 6 | Recognition over recall | 3 | Detail shortcuts only discoverable via `?` |
| 7 | Flexibility & efficiency | 2 | No triage/bulk from list; deep links lose j/k trail |
| 8 | Aesthetic & minimalist | 3 | Detail metadata run-on of 7+ items |
| 9 | Error recovery | 3 | Good retry/not-found states |
| 10 | Help & docs | 2 | Ignored empty state suggests actions without buttons; no docs links |

## Specificity
Grounded in copy and behaviour (vendor-frame collapse, culprit tint, "users not reported", "Logs within ±60 s"); list composition is category-generic.
Detector: CLI 0 findings. Overlay: low-contrast resolved badge 3.85:1 (TRUE, shared/issue-status-badge.ts:17, styles.css:57-58); nested-cards on stack-frame panel (FALSE, issue-detail.html:331); cream-palette (FALSE, DESIGN.md "Stone Canvas"). Dark: clean.

## Priority issues
- [P1] No triage from the list (no row actions, no multi-select, no bulk bar) — shape, layout
- [P1] Ignore is a one-key data-dropping action; Ignored filter also hides ignored issues with no recent drops (IssueController.java:123) — harden, clarify
- [P1] WCAG AA gaps: focus ring outline-ring/50 (~2.4:1, styles.css:131), resolved badge 3.85:1, env chips no aria-pressed, silent no-result search — audit, harden
- [P2] Detail dead ends: log rows not links, breadcrumbs truncate w/o expand, no frequency strip / first-seen release — layout, clarify
- [P2] Deep links lose list context (no n of N, j/k inert) — harden

## Personas
Alex: no list triage, no section-switch keys, Related links 4-5 tabs away. Sam: focus ring, badge contrast, unannounced chip state, unnamed scroll panels. Priya (on call): deep-link arrival loses position; no "is it spiking now"; log rows dead-end; no who/when resolved.

## Minor
Theme-switch flash of empty pills ~1 s; dark canvas reads neutral not navy; heavy h1 focus box after j/k; emptyTitle drops range when query present (issues.ts:179); "Sort:" prefix repeated per option; 375px table clips.

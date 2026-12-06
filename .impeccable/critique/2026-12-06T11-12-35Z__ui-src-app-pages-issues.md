---
target: issues list and issue detail
total_score: 22
max_score: 40
na_heuristics: 
p0_count: 1
p1_count: 3
target_identity: "file:ui/src/app/pages/issues"
timestamp: 2026-12-06T11-12-35Z
slug: ui-src-app-pages-issues
---
# Critique: Issues list + Issue detail

Method: dual-agent (A: design review · B: detector + browser). Data was MSW mocks; detector overlay injection blocked by the Browser pane's cross-port policy.

## Design Health Score: 22/40 (Acceptable)
| # | Heuristic | Score | Key issue |
|---|---|---|---|
| 1 | Visibility of System Status | 2 | No result count; not-found/API error → "Loading…" forever; Resolve/Ignore silent |
| 2 | Match System / Real World | 3 | Right vocabulary; "Age" merges two timestamps |
| 3 | User Control and Freedom | 2 | No undo on Resolve/Ignore; Esc inert; event pager not in URL |
| 4 | Consistency and Standards | 3 | Two outbound-link styles; rows act as links but aren't |
| 5 | Error Prevention | 2 | Ignore equal weight to Resolve, consequence unexplained |
| 6 | Recognition Rather Than Recall | 2 | Truncation without reveal; no Project on rows under All projects |
| 7 | Flexibility and Efficiency | 1 | No shortcuts; 20 Tabs to first row |
| 8 | Aesthetic and Minimalist Design | 3 | Dense, quiet; vendor frames on by default bury in-app frames |
| 9 | Error Recovery | 1 | Search-miss empty state blames DSN; no clear search; no API error states |
| 10 | Help and Documentation | 3 | Symbolication alert gives exact sentry-cli fix |

## Design Specificity
Mostly category-interchangeable layout on a disciplined token system. Product-specific: symbolication debug-ID warning; "Logs around this event" panel. Detector: template scan clean but partial (fragments); URL scan cream-palette = intentional Stone Canvas (false positive). Browser checks: /70 text 2.93:1 light / 4.05:1 dark (only failures of 177); active nav text colour overridden, no aria-current; focused row only default outline.

## Priority Issues
- [P0] Rows not keyboard-operable: `<tr tabindex=0 [routerLink]>` (issues.html:55-60); Enter inert, no link role, default focus outline. Fix: stretched `<a>` title link, j/k / ↑↓ roving focus, Enter, `/` search, 3px ring, skip link. → /impeccable harden
- [P1] Event not in URL (issue-detail.ts:195); release badge not a link; Open in Logs only with trace. Fix: ?event= via urlState, link release, always offer Logs, one outbound-link row. → /impeccable clarify, /impeccable layout
- [P1] Resolve/Ignore silent, no undo, no aria-live (issue-detail.ts:225-231). Fix: toast with Undo + consequence, Ignore description, role=status. → /impeccable harden, /impeccable clarify
- [P1] Missing states: not-found/error → Loading… forever; filter-blind empty copy blames DSN; bare loading; no count. → /impeccable harden
- [P2] AA gaps: /70 text 2.93:1; vendor frames opacity-50 ~2:1; no aria-pressed/expanded/current; unnamed range select and search; no list headings; static document.title. → /impeccable audit

## Persona Red Flags
Alex: 20 Tabs, no shortcuts, Enter inert, no next-issue from detail. Sam: rows generic/unactivatable, toggles unannounced, unnamed range, unlabeled sparklines, no route/status announcements. On-call dev: no Project on rows, no "surging now", logs buried, release not linked, event not shareable, vendor frames first, no users-affected on detail.

## Minor Observations
Truncated titles lack title attr; h1 name includes badge text; inline-restyled resolved badge and alert variant; « ‹ › read literally; mixed timestamp formats; env column grows tall.

## Questions
Split-view triage? What Ignore promises (reason/duration)? Default sort by acceleration vs last seen?

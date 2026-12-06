---
target: issues and issue detail pages
total_score: 26
max_score: 40
na_heuristics: 
p0_count: 0
p1_count: 2
target_identity: "file:/Users/alex/Documents/repos/outpost/ui/src/app/pages/issues"
timestamp: 2026-12-06T16-58-16Z
slug: ui-src-app-pages-issues
---
Method: dual-agent (A: design review · B: detector + browser overlay)

## Design Health Score
| # | Heuristic | Score | Key Issue |
|---|---|---|---|
| 1 | Visibility of System Status | 3 | Count in role=status; status tabs have no counts; Events/Users/sparkline windows don't follow the selected range |
| 2 | Match System / Real World | 3 | "Envs", ambiguous "Users", "Age" holds last seen; raw "WARNING" |
| 3 | User Control and Freedom | 3 | URL state + 10 s Undo; no keyboard return to list, no next issue |
| 4 | Consistency and Standards | 2 | 12h event time vs 24h breadcrumbs (issue-detail.ts:197); sans tag values break Machine Text Rule; inline resolved badge; error tint on warning issues (issue-detail.html:274) |
| 5 | Error Prevention | 3 | Consequence copy + undo; Ignore (drops at ingest) sits next to Resolve |
| 6 | Recognition Rather Than Recall | 2 | Project never shown on list or detail; only `/` shortcut discoverable |
| 7 | Flexibility and Efficiency | 2 | j/k on list only; detail has no shortcuts, no next issue, no bulk actions |
| 8 | Aesthetic and Minimalist Design | 3 | Calm, dense; vendor frames on by default (issue-detail.ts:89); void empty states |
| 9 | Error Recovery | 3 | Distinct, specific failure states with retry |
| 10 | Help and Documentation | 2 | Good symbolication help; no `?` shortcut overlay |
| **Total** | | **26/40** | **Acceptable** |

## Design Specificity Verdict
~70% authored for Outpost (consequence-first Ignore/Resolve copy, "N events dropped", sentry-cli debug-ID guidance, auto-expanded first in-app frame, trace/±60 s log fallback). The list table and empty states are category-interchangeable shadcn.
Detector: CLI clean (0). Overlay: cream-palette on body (false positive: the --background design token), nested-cards at issue-detail.html:220 in :197 (code well in card, borderline), low-contrast 4.3:1 line number on current-line tint at issue-detail.html:279 (real).

## Priority Issues
1. [P1] No Project identity on list or detail. Fix: project hue dot + name in culprit line (issues.html:125) and detail meta (issue-detail.html:21); hide when one project filtered. → clarify
2. [P1] Triage is a page-hop loop; detail not keyboard-first. Fix: e/i resolve/ignore, [ ] events, j/k next issue in list query, Esc back with focus restored, "Next unresolved" after resolve, `?` overlay. → harden, then shape
3. [P2] Investigation links (Trace/Logs/Release, issue-detail.html:127) are the weakest element; Logs collapsed at bottom (:361). Fix: labelled Related group under title, pager on its own row, Logs open/near Breadcrumbs. → layout
4. [P2] Stack trace buries in-app frames (showVendor=true). Fix: collapse vendor runs, stronger in-app marker, issue-level tint, fix 4.3:1 line number. → distill
5. [P2] Narrow widths: header/toolbar don't wrap, columns scroll off, detail title clamps. Fix: flex-wrap, drop Users/Envs <900px, stack actions under title. → adapt

## Persona Red Flags
Alex: detail has no shortcuts; ~19 tab stops back to data; faint focused-row tint; Down from search doesn't reach rows; no first-seen sort.
Sam: sparkline SVG unnamed; no h1 on list; unlabelled status group; document.title always "Outpost".
On-call dev: no Project; no "new in last hour"; 14d sparkline under 24h range; Trace link small; Users=0 reads as nobody affected (principle 4).

## Minor Observations
Shared status badge; top-anchored empty states; "search all statuses" action; copy button for event ID; mono release version; status counts; skeleton loading; low-contrast selected status tab in dark mode; verify dark-mode navy twin.

## Questions to Consider
Lead detail with the investigation path? Split-view triage instead of page hops? Make every count follow the range, or label each window?

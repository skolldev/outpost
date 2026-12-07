---
target: issue list + issue detail pages
total_score: 29
max_score: 40
na_heuristics: 
p0_count: 0
p1_count: 2
target_identity: "file:/Users/alex/Documents/repos/outpost/ui/src/app/pages/issues"
timestamp: 2026-12-07T00-25-56Z
slug: ui-src-app-pages-issues
---
# Critique: Issues list + Issue detail (2026-12-07)
Method: dual-agent (A: design review · B: detector + browser). B's overlay injection briefly landed in A's tab; both reverted.

## Scores (29/40, Good)
1 Status 3 (focused row nearly invisible) · 2 Real world 4 · 3 Control 3 (selection hides filters) · 4 Consistency 3 (ring-ring/50 vs DESIGN.md solid 2px Signal Blue; destructive alert restyled as warn) · 5 Prevention 4 · 6 Recognition 3 (detail Resolve/Mute keys tooltip-only) · 7 Efficiency 3 (no Drop shortcut/bulk, no sort key, inert tag chips) · 8 Aesthetic 3 (mobile header eats ~40%) · 9 Recovery 3 (no widen-time-range in empty search) · 10 Help 2 (no Mute/Drop/Resolve explanation)

## Specificity
Mostly authored: position readout, Related row, received-only labels, full keyboard model. Generic: list toolbar chrome, shortcut dialog.
Detector: CLI 0 findings. Overlay: cream-palette (styles.css:20, false positive — DESIGN.md mandates warm stone), nested-cards (issue-detail.html:430, code well in section; false positive in spirit).

## Priority issues
- [P1] Keyboard focus row near-invisible; ring-3 ring-ring/50 breaks DESIGN.md:390 (issues.html:180,198; issue-detail.html ×9). Fix: 2px Signal Blue inset row bar, spec outline, distinct selected tint. /impeccable polish
- [P1] Bulk-selection toolbar replaces tabs+search (issues.html:3-43). Fix: keep filters visible/inert; selection bar as sticky strip. /impeccable layout
- [P2] No "hot right now" signal for live incidents. Fix: derived, labelled spiking marker or last-hour count. /impeccable shape
- [P2] Detail-page shortcut hints tooltip-only (issue-detail.html:236-258) vs list <kbd>. /impeccable polish
- [P3] Mobile list: data columns clipped, nav wraps 3 rows. Fix: stacked row below sm, fold filters. /impeccable adapt

## Persona red flags
Alex: Drop mouse-only, no sort key, inert tag chips, single-item ⋯. Sam: focus indicator; 12px muted on sand row contrast. Priya (on-call): no velocity ranking, 14d default, no last-hour marker, Logs ±60s duplicated.

## Minor
Dark bg chroma 0.008 not navy; "first 34d ago" ambiguous; "Total" is window total; ‹ › glyphs vs Lucide chevrons; no tab counts; possible `/` first-keystroke drop (unverified); no done-state when Unresolved empties.

## Questions
Split view instead of two pages? Default sort "changed since last look"? Drop shortcut absence deliberate (ADR)?

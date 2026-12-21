---
target: "http://localhost:4200/settings/system-health"
total_score: 26
max_score: 40
na_heuristics: 
p0_count: 0
p1_count: 3
target_identity: "file:/Users/alex/Documents/repos/outpost/.claude/worktrees/system-health-598/ui/src/app/pages/settings/system-health/system-health.html"
target_fingerprint: "sha256:8eef4092dfd9f43f41fba68131658546366fe966eca0a5a7fa217e39bb5ebc98"
target_path: /Users/alex/Documents/repos/outpost/.claude/worktrees/system-health-598/ui/src/app/pages/settings/system-health/system-health.html
timestamp: 2026-12-21T10-47-03Z
slug: settings-system-health-system-health-html-0a187f22
---
Method: dual-agent (A: design review · B: detector and browser evidence)

# Critique: Settings → System health

## Design Health Score

| # | Heuristic | Score | Key issue |
|---|---|---|---|
| 1 | Visibility of system status | 2 | No page-level answer, and a failed refresh blanks everything |
| 2 | Match with the real world | 3 | Good vocabulary, but "spool" and "61,022 ms" leak through |
| 3 | User control and freedom | 3 | Refresh loses keyboard focus on every poll |
| 4 | Consistency and standards | 3 | "Set data retention" sounds like an action but opens external docs |
| 5 | Error prevention | 3 | An OK badge can sit beside a dead worker |
| 6 | Recognition over recall | 2 | The rules behind each status exist only in the docs |
| 7 | Flexibility and efficiency | 2 | No jump to a failing section, no links to affected monitors or projects |
| 8 | Aesthetic and minimalist design | 3 | Calm, but causes and routine zeros look the same |
| 9 | Error recovery | 2 | Says "Problem", not why or what to do |
| 10 | Help and documentation | 3 | Good guides, not tied to the failure |
| | **Total** | **26/40** | **Acceptable, near the top of the band** |

## Design Specificity Verdict

**Design review:** the content is specific to Outpost; the composition is close to generic. Rejected, Dropped and Discarded are kept apart, and the page is honest about restarts and disk space. But apart from small pills, a failing page looks the same as a healthy one. DESIGN.md asks for "quiet when nothing is wrong, and specific when something is", and only the first half is there.

**Detector:** the source scan found nothing. The in-browser scan raised one `cream-palette` finding. It's a false positive here: the colour is Outpost's own canvas token (`ui/src/styles.css:20`).

**Overlay:** injection worked, but there's no reliable overlay to look at now, because the UI server on `:4200` has since gone down.

## Overall Impression

This is a trustworthy status readout, but not yet a diagnostic tool. It answers "is something wrong?" and stops before "what, and what do I do?" Making it react to failure is the biggest opportunity.

## What's Working

1. **Honest data.** "Unknown", "Could not measure storage" and "since Outpost last started" avoid false precision.
2. **The status rail.** Headings and badges line up down the left on wide screens and move beside each other on narrow ones. Status is always text plus colour.
3. **Restraint.** One panel and one small bar list, with no gauges or KPI tiles. Leaving SDK discards without a badge is the right call.

## Priority Issues

**[P1] A Problem badge doesn't say what caused it**
- **What:** with simulated failures, "Dropped while storing 2,381" looked exactly like "Rejected, too large 12", which never affects the status. Five different conditions can change the Ingest status, and the page names none of them.
- **Why it matters:** the admin has to compare 11 equal-looking values, then open the docs.
- **Fix:** add one line at the top of any section that isn't OK, such as "2,381 items were lost while storing. Check the server log for database errors." Emphasise the values that triggered it. Ideally the server sends the reason, so the UI doesn't duplicate the thresholds.
- **Suggested command:** `/impeccable clarify`

**[P1] One failed refresh erases the last good reading**
- **What:** the panel, version and "Last refreshed" all vanish, leaving "Could not load system health." This also happened for real when the UI server dropped mid-review. The cause is the null fallback in `system-health.ts`, with everything behind `@if (health())`.
- **Why it matters:** the evidence disappears during an incident, when requests are most likely to fail.
- **Fix:** keep the last response under an alert: "Could not refresh. Showing values from 11:43:14. Trying again every 30 seconds."
- **Suggested command:** `/impeccable harden`

**[P1] Ingest can say OK with a worker permanently dead**
- **What:** `HealthRules.ingest` never sees the worker count, so "1 of 2 running" stays OK unless ingest stalls. A dead worker isn't restarted (`IngestWorkers.java:125`). I confirmed this in the code, not by killing a worker.
- **Why it matters:** a badge that contradicts the row beside it undermines every other OK.
- **Fix:** show Needs attention, with "Restart Outpost to bring it back". The rules agreed in skolldev/outpost#598 don't cover this case, so it's your decision.
- **Suggested command:** `/impeccable harden`

**[P2] No overall answer, and problems can sit below the fold**
- **What:** at 1280×900, a failed Data retention and an Uptime checker warning were both off-screen on load.
- **Why it matters:** "is it healthy?" takes a full scroll and a mental tally.
- **Fix:** add one line under the heading: "Everything is OK", or "2 problems: Ingest, Data retention", linked to the sections. The issue ruled out an overall score; a list of sections isn't one, but check that you agree.
- **Suggested command:** `/impeccable layout`

**[P2] Auto-refresh disrupts keyboard and screen reader users**
- **What:** Refresh is disabled while loading, so if it has focus, every 30-second poll drops focus to the page body. The spinner is a live region added on each poll, but status changes are never announced.
- **Why it matters:** WCAG 2.2 AA and keyboard use are product commitments.
- **Fix:** keep the button focusable, make background polls silent, and announce only status changes and finished manual refreshes.
- **Suggested command:** `/impeccable harden`

## Persona Red Flags

**Alex (power user)**
- "Monitors overdue" doesn't name or link the monitors, though they're one tab away.
- Projects in the SDK discards list aren't links.
- "Failed, see the server log" gives nothing to search for.
- "took 542,312 ms" has to be converted by hand.

**Sam (keyboard and screen reader)**
- Loses focus on refresh and never hears a status change.
- The load-error alert fails contrast in light mode: 4.04:1 for the title and 3.66:1 for the description, against a 4.5:1 minimum. It's the shared alert, so other pages are affected too.
- The status badges pass in both themes, at 4.63:1 or better.

## Minor Observations

- "1 weekly partitions" is a plural bug; `plural()` already exists in the file.
- "Set data retention" should open the Data retention tab, with the guide linked separately.
- With "Keep all telemetry", "Next run" doesn't say what will run. It still cleans up uptime checks and other history.
- Turned-off uptime checks still show an OK badge.
- The two SDK discard lists have no headings.
- Queue wait is one long string that wraps mid-value. Use a row per signal.
- In Storage, the four signals add up to about 990 MB of 1.1 GB, with the rest unexplained. The current partial week looks like a sharp drop.
- The version should be in mono, per DESIGN.md.
- At 375 px the shared settings tabs overflow and hide the active tab. This predates the branch.

## Questions to Consider

1. If a healthy installation needs one sentence, why show about 35 values? Could healthy sections collapse?
2. Admins only see this page if they visit it. Should a Problem show on the Settings nav item?
3. PRODUCT.md says people and agents read the same truth. Should agents be able to read this too?

**Not verified:** every failing state was simulated in the browser rather than produced by the server. No real screen reader was used, and dark mode with data was only checked at wide widths.

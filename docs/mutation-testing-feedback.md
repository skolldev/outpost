# Mutation testing feedback

Field reports from agent sessions that ran mutation testing. Written by the
`mutation-testing-feedback` skill; newest last.

## 2026-12-03 · server · claude/mattpocock-skills-238-9d1f8a

I made `get_issue_context`'s log window end at the Event's instant (an exclusive bound 1 µs later) instead of a second after it (#238).

The run took about three minutes in the background while `check` ran, and cost me nothing on my own diff. It listed 77 mutants: 56 killed and 21 survivors, none of them on a line I touched. So it confirmed what the red→green loop had already shown. Dropping the 1 µs step from `exclusiveEnd()`, or bringing back the old bound, each fails `theLogWindowEndsAtTheEventAndLeavesOutWhatWasLoggedAfterIt`. That is reassurance, not new information. The 21 untouched-line survivors are the useful part, because they map real gaps in `IssueContextTool`'s pre-existing coverage. Nothing asserts the order of log records (removing `Collections.reverse` survives), and nothing checks `frames_in_stack`, `lineno`, `in_app` or the outermost frame. The frame, breadcrumb, log-count and body-length truncation caveats are untested in both directions, and so are the off-by-one boundaries on the clamp of `log_window_minutes` (1 and 60). I closed none of these, because they are out of scope for a one-line bug fix, and handed them to the user as a list. I saw no noise: no equivalent mutants, no setup kills, no cached replays. For a change this small, I would make the run mandatory only when the diff adds a branch. Mutating a whole class to check one changed constant mostly surfaces other people's debt. That debt is worth having, but it belongs in its own ticket, not a bug-fix PR.

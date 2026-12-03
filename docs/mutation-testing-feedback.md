# Mutation testing feedback

Field reports from agent sessions that ran mutation testing. Written by the
`mutation-testing-feedback` skill; newest last.

## 2026-12-03 · server · claude/mattpocock-skills-238-9d1f8a

I made `get_issue_context`'s log window end at the Event's instant (an exclusive bound 1 µs later) instead of a second after it (#238).

The run took about three minutes in the background while `check` ran, and cost me nothing on my own diff. It listed 77 mutants: 56 killed and 21 survivors, none of them on a line I touched. So it confirmed what the red→green loop had already shown. Dropping the 1 µs step from `exclusiveEnd()`, or bringing back the old bound, each fails `theLogWindowEndsAtTheEventAndLeavesOutWhatWasLoggedAfterIt`. That is reassurance, not new information. The 21 untouched-line survivors are the useful part, because they map real gaps in `IssueContextTool`'s pre-existing coverage. Nothing asserts the order of log records (removing `Collections.reverse` survives), and nothing checks `frames_in_stack`, `lineno`, `in_app` or the outermost frame. The frame, breadcrumb, log-count and body-length truncation caveats are untested in both directions, and so are the off-by-one boundaries on the clamp of `log_window_minutes` (1 and 60). I closed none of these, because they are out of scope for a one-line bug fix, and handed them to the user as a list. I saw no noise: no equivalent mutants, no setup kills, no cached replays. For a change this small, I would make the run mandatory only when the diff adds a branch. Mutating a whole class to check one changed constant mostly surfaces other people's debt. That debt is worth having, but it belongs in its own ticket, not a bug-fix PR.

## 2026-12-03 · server · claude/mattpocock-skills-230-9b09ee

Uptime incident notifications now link to `/uptime/<monitor id>` instead of `/uptime`.

For a three-line change it cost about 12.5 minutes of wall-clock time and caught nothing. The ticket had already pushed me to assert the exact URL in both the started and resolved payloads, so the two mutants on touched lines (115 and 118, dropped `deliverIncident` calls) were killed before the run began. The report listed 58 mutants on `NotificationService`: I closed none and handed 12 survivors or uncovered mutants on untouched lines to the user. Two are worth a test: `settingsLink` returning "" is a real missing assertion in `TestSendIntegrationTest`, and removing the advisory lock (164/191) survives because the flood test posts serially and never opens the race. The rest is noise: 4 lifecycle mutants that only show at startup or shutdown, 1 equivalent interrupt return, and 3 uncovered branches reachable only by races or shutdown. Each of the 23 TIMED_OUT kills used up a full 30-second async wait, which is where most of the run's time went. I'd change two things: scope the run to the methods the diff touched, not the whole class, so a small edit to a big service doesn't pay for the whole class's backlog; and give PIT a shorter timeout factor for the delivery tests, so a mutant that stops delivery counts as a timeout in seconds, not half a minute.

## 2026-12-03 · server · claude/payload-doc-sync-test

Notification deep links now come from one `NotificationLinks` type, and a new test pins the Generic JSON payload doc to what Outpost actually sends.

The run took about 9.5 minutes and confirmed what I already knew. PIT made only two mutants in the new `NotificationLinks` (both "return \"\""), and the new doc test killed both. The rest of the run re-mutated all of `NotificationService` for three changed lines, repeating the 23 timeouts and the same 12 untouched-line mutants from the previous entry. The one new signal was a flip: removing the advisory-lock `query` (line 189) timed out this time, while removing the call to it (162) survived. That's the same race the flood test only sometimes opens. It means the rate-cap lock's verdict is luck, and the planned concurrent test is the fix. The report also missed a link that the doc test does pin, which reminded me to check its claims against the tests. My recommendation stands: report untouched lines as one count, and scope mutation to the methods the diff touched.

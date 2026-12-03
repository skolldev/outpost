# Mutation testing feedback

Field reports from agent sessions that ran mutation testing. Written by the
`mutation-testing-feedback` skill; newest last.

## 2026-12-03 · server · test/issue-context-mutants

I added tests to `McpSurfaceIntegrationTest` for the 21 `IssueContextTool` mutants that #238's run turned up on lines it didn't touch, and changed no production code.

I think this was worth it. A follow-up run killed all 76 mutants in the class, none in setup, in a 1m 41s PIT run, and the whole session took about 25 minutes. The survivors weren't bugs. They were missing assertions on behaviour an agent relies on: no test ever exceeded `MAX_STACK_FRAMES`, `MAX_BREADCRUMBS`, `MAX_LOG_RECORDS` or the 2,000-character body limit, so nothing showed those caveats appear. Removing `Collections.reverse` or `Collections.sort` went unnoticed because each list held only one element or didn't check order. The window clamp was tested only well beyond its bounds, never at 1 and 60. Nine targeted tests, plus tighter assertions on the existing end-to-end test, now pin each limit at its boundary. A mutant can't see some gaps: PIT never flips the frame loop's `i--` or the constants, so I asserted frame order and the 40-frame limit directly. The workflow had one rough edge. `mutate-diff.sh` mutates only classes the diff changes, so a test-only follow-up like this one finds nothing, and the agent had to call `./gradlew pitest -Ppit.classes=…` by hand. A `--class` option on the script would make "close the survivors on untouched lines" a one-liner.

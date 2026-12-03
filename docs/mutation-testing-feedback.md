# Mutation testing feedback

Field reports from agent sessions that ran mutation testing. Written by the
`mutation-testing-feedback` skill; newest last.

## 2026-12-03 · server + ui · claude/mattpocock-skills-264-75e670

Trace search gained exact `name`, `op` and `no_op` filters, and the Transaction Group detail links now use them instead of the free-text `query` (#264).

On this change it found nothing to fix, and the time didn't buy me anything for this diff. The server run (about 4 minutes, 34 mutants on `TraceController`) killed every mutant on the lines I touched, including negating `if (noOp)`, which my test-first integration tests already covered. The UI run (about 8 minutes, 210 mutants over three files) left two survivors on touched lines. Both were equivalent: in `removeFilter`, `no_op` is the only key that reaches the last two branches. I closed nothing and wrote no new test. The useful output was the side inventory of older gaps on lines I didn't touch: no spec clicks the max-duration chip or "Load more". No trace-search test filters by environment or release, or uses a `query` that matches one transaction but not the other. I passed those on rather than widening the PR. The noise cost real time. Five server and five UI mutants hit timeouts because of the 10-second polling loops in `TraceQueryIntegrationTest`, which makes each run slower. One UI timeout looked like a hang, not a kill, and I had to judge that myself. Fourteen UI mutants are equivalent, on `?.` and template-guarded computeds. I would scope the UI run to the lines the diff touched rather than whole files. With TDD on a small diff, the run mostly re-confirms what the red step already showed.

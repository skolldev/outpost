# UI project instructions

Angular 22, standalone components, signals + `ChangeDetectionStrategy.OnPush`
everywhere. spartan/ui: Brain primitives from npm, Helm components vendored in
`libs/ui/*` and imported as `@spartan-ng/helm/<name>`.

## Idioms

**Idioms** for state, URL state, forms, data loading, styling and charts live in
`../docs/ui-idioms.md` (repo root). Read it before adding or changing a page, a form, or how a
page loads data.

## Testing

Drive tests through Wallaby while iterating: start with
`wallaby_allTestsForFile` on the spec. `No data available` means Wallaby
isn't running this checkout (in a `.claude/worktrees/*` session it never is,
because it is attached to the main checkout), so run specs from `ui/` with
`pnpm -s test:report --include <spec>`. It prints one line on success, or
each failing test with its message, spec line and whatever it wrote to the
console, so a `console.log` in a spec is a working probe. The full log is in
`ui/tmp/test.log`. Without `--include` it runs the whole suite, which you
also do before a PR. Bare `npx vitest` fails every app spec under `src/`:
the Angular builder behind `ng test` is their only CLI entry. Specs under
`tools/` are plain Vitest; run one with
`npx vitest run --config tools/vitest.config.ts <spec>`.

`Denied ID …?raw` in Wallaby: see ADR 0036 and `vitest.wallaby.config.ts`
(wired via `runnerConfig: true` in `angular.json`); a Wallaby restart clears it.

Specs are `*.spec.ts` colocated in `pages/`, using `@testing-library/angular`

- `user-event` + MSW (`src/mocks/node.ts`); provide `provideHttpClient()` and
  a fake `Session` via DI (template: `pages/settings.spec.ts`).

Gotchas:

- Specs run in `Asia/Kolkata` (UTC+5:30, no DST; pinned in `vitest-setup.ts`),
  so a date spec can assert exact local times and labels.
- MSW handlers must cover **every request the component's constructor makes**
  (including admin-only loads): `onUnhandledRequest: 'error'` fails the run on
  an unhandled request and names its spec file; the "last test" it names may be
  a later one.
- `hlm-native-select` puts the labeled `id` on a non-labellable wrapper, so
  `getByLabelText` cannot reach the inner `<select>` — query it via the
  wrapper instead (see the `nativeSelect()` helper in `pages/settings.spec.ts`).
- `getByText` on short labels (e.g. "1m") can collide with `<option>` text;
  scope table assertions with `within(screen.getByRole('table'))`.
- To hold a request in flight, answer it through `held()`
  (`src/mocks/deferred.ts`): await `requested`, then assert the waiting state
  with `findBy…`, because the request can go out before the page renders.
  Await `answered` before asserting what the answer left on screen. Both are
  events, so a spec that awaits them tests the order it claims, where a timed
  sleep can pass before the request was ever made.
- To assert which requests went out, or that none did, record them with
  `watchNetwork()` (`src/mocks/network.ts`) and `await network.idle()` before
  asserting `network.paths`.
- Run `npx prettier --check` on touched files; ESLint (angular-eslint) is
  enforced.

## Mutation testing

Once the suite is green on a change to `.ts` under `src/app`, specs included,
and the review's fixes are in, run the `ui-mutation-tester` agent once on the diff (by hand:
`pnpm mutate`). It mutates the declarations the diff touched: class members
and top-level functions and constants, with the declarations that read a
touched constant, signal or injected service, and reports the mutants on
the lines the diff changed apart from the rest. Kill every **gap** and
**uncovered** mutant on changed lines by adding the missing spec or
assertion, or argue in the PR body why the mutant is equivalent. Then
`pnpm mutate --survivors` runs only the mutants the last run left, so you see
each new spec kill its mutant rather than reverting lines by hand; add
`--every-killer` to see whether your spec is among the killers. Then run the
`mutation-testing-feedback` skill to log your field report. Templates and
styles are not mutated, so a change to those alone skips this step.

A mutant outside changed lines that the agent tags `in reach` runs only
because of the change, such as a reader of a signal whose default it
changed: kill it like one on a changed line. The other mutants outside
changed lines are a baseline question, not part of the change: the rest of a touched declaration, the readers it brought in, and a
whole file the change did not write (a renamed file, a changed class header,
or a change to specs alone, which mutates the source the specs are named
after; name that file to the agent when the spec is not named after it).
What the file's baseline lists is settled. Hand the user the rest and ask
whether to baseline the file with `/mutation-baseline`. ADR-0043 has the
harness decisions.

## No comments

Code comments are banned (ADR 0031): `pnpm lint` runs `outpost/no-comments`,
ratcheted by `eslint-suppressions.json`. Put a decision in an ADR, a debt in
an issue, an invariant in a test, and a local "why" in a name. After deleting
comments run `pnpm comments:baseline` and commit the lowered counts. The
`/delete-comment` skill sweeps a directory.

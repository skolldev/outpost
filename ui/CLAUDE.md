# UI project instructions

Angular 22, standalone components, signals + `ChangeDetectionStrategy.OnPush`
everywhere. spartan/ui: Brain primitives from npm, Helm components vendored in
`libs/ui/*` and imported as `@spartan-ng/helm/<name>`.

## Idioms

**Idioms** for state, URL state, forms, data loading, styling and charts live in
`../docs/ui-idioms.md` (repo root). Read it before adding or changing a page, a form, or how a
page loads data.

## Testing

Drive tests through Wallaby while iterating. `npx ng test --watch=false` runs
the whole suite once in a few seconds: use it where Wallaby isn't connected,
and for a whole-suite result before a PR. Bare `npx vitest` fails every app
spec under `src/`: the Angular builder behind `ng test` is their only CLI entry.
Specs under `tools/` are plain Vitest; run one with
`npx vitest run --config tools/vitest.config.ts <spec>`.

In a `.claude/worktrees/*` session Wallaby is attached to the main checkout, so
run specs with `cd ui && npx ng test --watch=false --include <spec>`.

`Denied ID …?raw` in Wallaby: see ADR 0036 and `vitest.wallaby.config.ts`
(wired via `runnerConfig: true` in `angular.json`); a Wallaby restart clears it.

Specs are `*.spec.ts` colocated in `pages/`, using `@testing-library/angular`

- `user-event` + MSW (`src/mocks/node.ts`); provide `provideHttpClient()` and
  a fake `Session` via DI (template: `pages/settings.spec.ts`).

Gotchas:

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
  (`src/mocks/deferred.ts`): await `requested` before asserting the waiting
  state, and `answered` before asserting what the answer left on screen. Both
  are events, so a spec that awaits them tests the order it claims, where a
  timed sleep can pass before the request was ever made.
- Run `npx prettier --check` on touched files; ESLint (angular-eslint) is
  enforced.

## Mutation testing

Once the suite is green on a change to `.ts` under `src/app`, specs included,
and before review, run the `ui-mutation-tester` agent on the diff (by hand:
`pnpm mutate`). It mutates the declarations the diff touched: class members
and top-level functions and constants, with the declarations that read a
touched constant, signal or injected service, and reports the mutants on
the lines the diff changed apart from the rest. Kill every **gap** and
**uncovered** mutant on changed lines by adding the missing spec or
assertion, or argue in the PR body why the mutant is equivalent. Then run the
`mutation-testing-feedback` skill to log your field report. Templates and
styles are not mutated, so a change to those alone skips this step.

Mutants outside changed lines are a baseline question, not part of the
change: the rest of a touched declaration, the readers it brought in, and a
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

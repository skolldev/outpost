# UI project instructions

Angular 22, standalone components, signals + `ChangeDetectionStrategy.OnPush`
everywhere. spartan/ui: Brain primitives from npm, Helm components vendored in
`libs/ui/*` and imported as `@spartan-ng/helm/<name>`.

## Idioms

- State: injectable singleton services holding signals (`core/session.ts`,
  `core/filters.ts`, `core/projects.ts`) — no store library. `GlobalFilters`
  keeps project/environment/range in URL query params. A link into another
  section binds `[queryParams]="filters.linkParams({...})"` — the global filters
  plus what the link names; only links within a section (list ↔ its detail)
  use `queryParamsHandling="merge"`, so page-local filters never leak across
  sections (ADR 0032).
- URL state: declare a page's query params once with `urlState({...})` and the
  `param.*` codecs (`core/url-state.ts`) — it gives typed, validated signals
  and `set(patch)`; ESLint rejects reading or writing the router's query params
  outside `core/`. A search box is `urlSearch()` from the same file, and a
  "Load more" list is `keysetList()` (`core/keyset-list.ts`), which resets its
  cursor whenever the request changes. In specs, stand in for `GlobalFilters`
  with `fakeGlobalFilters()` / `provideGlobalFilters()` from
  `src/mocks/global-filters.ts`.
- Data-entry forms use **Angular Signal Forms** (`@angular/forms/signals`): a
  typed model `signal`, `form(model, schema)` with **synchronous** validators,
  and `[formField]` bindings on the spartan controls (which implement
  `FormValueControl`/`FormCheckboxControl` — `hlmInput`, `hlm-checkbox`,
  `hlm-select`). Show client-side errors inline in a reserved one-line slot
  inside the `hlmField` (`@spartan-ng/helm/field`): a `<div class="min-h-5">`
  holding `@if (field().errors()[0]; as error)` → `hlm-field-error`, so an
  error never shifts the form; word messages to fit on one line (template:
  `pages/settings/uptime-monitors`). Older forms still `@for` every error —
  move them to the slot when touched. Disable submit while `f().invalid()`. A
  create/edit form opens in an `hlm-dialog` bound to a `dialogOpen` signal via
  `[state]`/`(closed)` (template: `pages/settings/uptime-monitors`). Bind the
  `<form>` with `[formRoot]` and register the submit action via `form()`'s
  `submission` option — `FormRoot` runs it on submit and only when valid, so it
  calls `api.x()` and reloads the list on success (template: `pages/login`). The
  **server**
  outcome is reported through the `Feedback` seam (`core/feedback.ts`) —
  `feedback.error(...)`/`feedback.success(...)`, never an inline signal (ADR
  0007); validation is client-side, the toast is for what validation can't
  catch. Persistent page state, such as a failed initial load, may still use an
  inline signal (see `pages/settings/data-retention`). Filter/search boxes are
  **not** forms — they stay on `FormsModule`, bound to a `urlSearch()` as
  `[ngModel]="search.text()" (ngModelChange)="search.type($event)"` (see
  `pages/issues`, `pages/logs`, `pages/traces`). See ADR 0008.
- API: a page that refetches as its filters change reads through
  `httpResource` (or `keysetList`) with params from
  `toQueryParams<SomeFilters>({...})` (`core/query-params.ts`; pass the type
  so a misspelled key fails to compile). One-off reads and mutations are
  methods on `core/api.ts` returning `Observable`; an endpoint read only
  through `httpResource` has no method there. Every response type is an
  interface in `core/models.ts` with **snake_case** fields matching the JSON.
- Styling: Tailwind v4 with semantic tokens only (`bg-card`,
  `text-muted-foreground`, `--level-*` for status colors) — never raw colors.
  New tokens must be added to **both** `:root` and `:root.dark` in
  `src/styles.css`.
- No charting library: sparklines/stripes are hand-rolled SVG or %-positioned
  divs (`shared/sparkline.ts`, trace waterfall + `hlm-popover` hover pattern
  in `pages/trace-detail.html`, linked stripe row with `hlmTooltip` in
  `pages/uptime/uptime-stripes.ts`).

## Wallaby and `Denied ID …?raw` errors

Wallaby serves files it saw change mid-session from `~/.wallaby/cache/**`
instead of their project paths. Vite's `server.fs.allow` check on `?raw` ids
(what `templateUrl` compiles to) rejects paths outside the allow list, so a
template edit used to wedge its specs with `Denied ID …/<file>.html?raw` until
Wallaby was restarted. **Fixed** by `vitest.wallaby.config.ts` (wired up via
`runnerConfig: true` in `angular.json`), which adds `~/.wallaby` to
`server.fs.allow` — template edits with any tool are now safe while Wallaby
runs.

If the error ever reappears, those two files are the first place to look; it is
never a code bug (`npx tsc --noEmit` and `ng build` will pass), and a Wallaby
restart clears it.

## Testing

Drive tests through Wallaby while iterating. `npx ng test --watch=false` runs
the whole suite once in a few seconds: use it where Wallaby isn't connected,
and for a whole-suite result before a PR. Bare `npx vitest` fails every file —
the Angular builder behind `ng test` is the only CLI entry.

Specs are `*.spec.ts` colocated in `pages/`, using `@testing-library/angular`

- `user-event` + MSW (`src/mocks/node.ts`); provide `provideHttpClient()` and
  a fake `Session` via DI (template: `pages/settings.spec.ts`).

Gotchas:

- MSW handlers must cover **every request the component's constructor makes**
  (including admin-only loads) — a missing handler rejects the fetch and fails
  unrelated assertions.
- `hlm-native-select` puts the labeled `id` on a non-labellable wrapper, so
  `getByLabelText` cannot reach the inner `<select>` — query it via the
  wrapper instead (see the `nativeSelect()` helper in `pages/settings.spec.ts`).
- `getByText` on short labels (e.g. "1m") can collide with `<option>` text;
  scope table assertions with `within(screen.getByRole('table'))`.
- Run `npx prettier --check` on touched files; ESLint (angular-eslint) is
  enforced.

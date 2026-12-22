# UI idioms

How the Angular app in `ui/` is put together; paths are under `ui/src/app/`
unless they say otherwise. Each bullet names the file to copy
from; the ADRs it cites hold the reasons.

- State: injectable singleton services holding signals (`core/session.ts`,
  `core/filters.ts`, `core/projects.ts`) — no store library. `GlobalFilters`
  keeps project/environment/range in URL query params. A link into another
  section binds `[queryParams]="filters.linkParams({...})"` — the global filters
  plus what the link names; only links within a section (list ↔ its detail)
  use `queryParamsHandling="merge"`, so page-local filters never leak across
  sections (ADR 0032). Naming `project` in `linkParams` replaces the header's
  Project filter for every page after it; a page's own project identity takes
  its own key, as a Transaction Group's `group_project` does (ADR 0032).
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
  catch. Exception: a 409 whose body names a field (`{ detail, field }`, e.g. a
  taken Project slug) is returned from the submit action as a `server` error
  on that field, so it shows in the field's slot (template:
  `pages/settings/projects`, ADR 0008). Persistent page state, such as a failed initial load, may still use an
  inline signal (see `pages/settings/data-retention`). Filter/search boxes are
  **not** forms — they stay on `FormsModule`, bound to a `urlSearch()` as
  `[ngModel]="search.text()" (ngModelChange)="search.type($event)"` (see
  `pages/issues`, `pages/logs`, `pages/traces`). See ADR 0008.
- API: a page that refetches as its filters change reads through
  `httpResource` (or `keysetList`) with params from
  `toQueryParams<SomeFilters>({...})` (`core/query-params.ts`; pass the type
  so a misspelled key fails to compile). Read such a resource through
  `latestValue()` (`core/latest-value.ts`): a changed request drops an
  `httpResource`'s value until the new one lands, so reading `value()` directly
  empties the table or redraws the chart on every filter change. Read any
  other resource through `valueOr(resource, fallback)` (`core/value-or.ts`),
  never `value()` itself: `value()` throws once the request fails, even with a
  `defaultValue`, and takes the page down with it. A resource keyed by a
  selection (a release's artifacts, a project's environments) uses `valueOr`
  rather than `latestValue`, so the previous selection's rows never show
  (ADR 0033); `pnpm lint` rejects an unguarded `value` read
  (`outpost/no-raw-resource-value`). One-off reads and mutations are
  methods on `core/api.ts` returning `Observable`; an endpoint read only
  through `httpResource` has no method there. Every response type is an
  interface in `core/models.ts` with **snake_case** fields matching the JSON.
- Issue status: every change goes through `IssueTriage` (`core/issue-triage.ts`):
  `plan()` says what Resolve or Mute would do and `apply()` does it. `setDropping()`
  drops new Events, once the page has asked for confirmation, or stores them again.
  A page that shows Issues registers `onChanged()` in its constructor and hears
  every change, Undo included, whichever page made it. It applies the change to
  what it already shows, and loads again (`keysetList`'s `restart()`) when an Issue
  is missing or a request in flight may predate the change.
- Styling: Tailwind v4; semantic tokens only (`CODING_STANDARDS.md`); `pnpm lint` rejects a `var(--…)` that no stylesheet defines.
- No charting library: sparklines/stripes are hand-rolled SVG or %-positioned
  divs (`shared/sparkline.ts`, trace waterfall + `hlm-popover` hover pattern
  in `pages/trace-detail.html`, linked stripe row with `hlmTooltip` in
  `pages/uptime/uptime-stripes.ts`). Chart decisions (bucket grid, empty buckets, time
  axes, the Log Timeline's keyboard brush and text alternative) live in ADR-0035.
- Pickers and popovers: free text with suggestions is `hlm-autocomplete-search`
  (bind `[(search)]`, or `[search]` plus `(searchChange)` when typing must
  also update another field); `hlm-combobox` accepts only its listed options. The
  Logs Add filter popover (`pages/logs/log-filter-builder.ts`) shows the pattern, and these spartan
  behaviours its code works around:
  - `hlm-popover` puts `role="dialog"` on the CDK pane, where nothing can
    name it, and has no `role` input. Provide
    `provideBrnPopoverDefaultOptions({ role: null })` and put
    `role="dialog"` plus `aria-label` on `hlm-popover-content`.
  - Name the `hlmAutocompleteList` with `aria-labelledby` pointing at the
    field's label; nothing names it by default.
  - Escape in a field with text and no open list clears the field and cancels
    the event, so a surrounding popover stays open; handle
    `(keydown.escape)` around the field to close it.
  - The autocomplete input cancels every Enter, so a surrounding `<form>`
    never submits; handle `(keydown.enter)` on the field.
  - In specs, arrow keys move no highlight: CDK key managers read
    `keyCode`, which user-event never sets. Fire the keydown with
    `fireEvent.keyDown(input, { key: 'ArrowDown', keyCode: 40 })`.

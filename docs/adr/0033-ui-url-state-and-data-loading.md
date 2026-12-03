# UI URL state and data loading

Every UI view is meant to be shareable, so filter state lives in the URL, and most pages refetch as those filters change. These are the decisions behind `core/url-state.ts`, `core/filters.ts`, `core/query-params.ts`, `core/keyset-list.ts` and `core/latest-value.ts`. `docs/ui-idioms.md` says how to use them; this says why they are shaped this way.

## Decisions

- **One module owns the router's query params.** Outside `core/`, a page declares its params once as a schema of codecs (`urlState({...})`) and gets typed signals and a setter. ESLint rejects reading `queryParams` or writing `queryParamsHandling` anywhere else, so no page grows its own parsing.
- **A codec never throws.** A hand-edited URL is input: whatever a codec can't read becomes its default, so a bad value never reaches a request. `format` returns `null` to leave a param out, which is how defaults stay out of the URL and out of links.
- **Present-and-empty is a value.** An `enum` codec may include `''`, so `status=` (the Issues page's "All") is a choice distinct from an absent `status` (the default, unresolved).
- **Each param is its own signal, compared structurally.** A signal changes only when its own parsed value changes, not when another param does. Parsed values are small and plain, so structural equality is cheap, and it stops a fresh-but-identical array from looking like a change. This is what keeps a Logs brush drag from refetching the chart (ADR-0011).
- **Searches and drags replace the history entry.** `set(patch, { replaceUrl: true })` is used for changes that would otherwise bury the Back button. A search box (`urlSearch`) debounces typing into the URL, so one search is one Back step however many pauses it took. It remembers the value it last wrote, so its own write coming back through the router isn't mistaken for a change made elsewhere (Back, a link), which shows up in the box at once. Another filter changing mid-word does not wipe the box.
- **`from` re-anchors on the page, not the query.** `GlobalFilters.from` re-reads "now" when the range or the route path changes, so moving to another page slides the window forward. A query-only change keeps it, or every page filter and brush drag would refetch with a new `from`. A tab left on one page stays anchored until the next page change.
- **`toQueryParams` drops filters that narrow nothing**: `undefined`, `null`, `''`, `[]` and `false`. The request then stays stable while a filter is unset. `0` is a real bound and is kept. Callers pass the filters type explicitly, so a misspelled key fails to compile.
- **A keyset cursor belongs to one exact request.** `keysetList` starts again from page one on any change to its request, so nothing has to list which fields reset pagination. Returning `undefined` idles the list and keeps its rows. The rows are writable because a page can have another source of rows: the Logs live tail prepends to them while the request is idle. The cursor is read untracked, so the effect runs when a response lands, not when the cursor is set.
- **Pages read refetching resources through `latestValue`.** A changed request puts an `httpResource` back to loading with no value; only `reload()` keeps the old one. Reading `value()` directly empties a table or unmounts a chart on every filter change and redraws it a moment later. An error or an idle request still clears the held value.
- **A resource keyed by a selection reads `value()` directly.** When the request names a different thing rather than narrowing the same list (the expanded release's artifacts, the picked project's environments), the old rows belong to the previous selection, so holding them would show the wrong data. With `defaultValue: []` the empty state already covers loading, and ESLint rejects re-deriving it as `isLoading() ? … : value()`.

## Consequences

- **Defaults are invisible in URLs.** A link carries only non-default params, so changing a default changes what every old link means.
- **A page that needs a param shared by two sections has to name it in the link** (ADR-0032); nothing rides along.

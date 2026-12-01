# UI test harness

UI specs run under Vitest through `ng test` (and Wallaby), in jsdom, with `@testing-library/angular` and MSW. These are the decisions about the harness itself; `ui/CLAUDE.md` has the how-to.

## Decisions

- **jsdom gaps are shimmed in `vitest-setup.ts`, not per spec.** jsdom has no layout engine, so `Element.prototype.scrollIntoView` is undefined, and spartan's `hlm-select` calls it when its listbox opens; it is stubbed to a no-op. jsdom has no `window.matchMedia` either, which `Theme` reads at startup; the stub reports a light OS, and `theme.spec.ts` swaps in a controllable one. Node 25+ defines its own `localStorage` global, which is undefined without `--localstorage-file` and shadows jsdom's, so the setup falls back to jsdom's Storage.
- **Wallaby gets its own Vitest overrides** in `vitest.wallaby.config.ts`, wired through `runnerConfig: true` in `angular.json`. Wallaby prefers that file; `ng test` looks for `vitest-base.config.ts` and ignores it. Wallaby serves files changed mid-session from `~/.wallaby/cache` while unchanged files keep their project paths, and Vite's `server.fs` allow-list rejects `?raw` template imports from outside the project (`Denied ID …?raw`). The override lists `~/.wallaby` in `server.fs.allow`. Setting `allow` replaces the default (the workspace root only), so the repo root is listed alongside it.
- **Server-Sent Events use a hand-written `EventSource` stand-in**, because MSW can't intercept SSE. Each instance registers itself, so a spec can push messages and assert on the URL it opened.
- **Specs stand in for `GlobalFilters` with `fakeGlobalFilters()`** (`src/mocks/global-filters.ts`). It exposes the same signals, set directly rather than read from a URL, so a spec pins the filter context, above all `from`, which the real one derives from the clock. Its setters and `linkParams` behave like the real URL round-trip. Specs about which params a link carries use the real `GlobalFilters` instead (ADR-0032).
- **A route is made real when navigation is what's under test** (a row click, a deep link), so the spec proves the link works rather than testing its own routing. Otherwise `provideRouter([])` is enough.
- **Specs assert through accessible names and text, not geometry.** Short cells are scoped to their table, since text like `42ms` collides with prose elsewhere. Spartan's `hlm-select` is driven as an ARIA combobox: open it by its label, then pick an option by name.
- **`feedback.spec.ts` spies sonner's `toast` directly** to pin the lifetimes `Feedback` owns (ADR-0007). Every other spec spies the `Feedback` seam.
- **MSW handlers cover every request a component's constructor makes**, admin-only loads included. A missing handler rejects the fetch and fails unrelated assertions.

# A route says which global filters the shell shows

The shell's filter row (Projects, Environments, time range) rendered on every page, though Releases, an Uptime monitor, Account, Preferences, What's new and Settings read none of it, and the Uptime list ignores the range. A path regex hid the range on `/uptime`; each new exception would have added another.

## Decisions

- **Each route under the shell declares the filters its page reads** with `data: showsGlobalFilters(...)` (`ui/src/app/core/filter-scope.ts`). The shell takes the deepest declaration on the active route chain, so `settings` declares once for all its children.
- **A route that declares nothing shows no filters.** The route-table spec lists the filters of every page inside the shell, so a new page fails it until it says which apply.
- **When nothing in the row is shown, the row itself is not rendered**, so no empty strip is left under the navigation. The Environments chips also count as hidden while the in-scope Projects have no Environments.
- **Hiding a control leaves its value alone.** The values stay in the URL and in `GlobalFilters.linkParams()`, so the nav links carry them and returning to Issues finds them as they were.
- **The Release page shows only Environments**: it scopes its Issue counts and evidence by the global Environments but takes its Project from its own URL (ADR-0009).

## Considered options

- **Each page tells the shell through a service, like `RangeHold` (ADR-0052).** Rejected: which filters a page reads is fixed per page, not a state that changes while it is open, and route data lets the spec check every page in one place.
- **Show all filters when a route declares nothing.** Rejected: a new page would show a scoping it does not apply until someone noticed.

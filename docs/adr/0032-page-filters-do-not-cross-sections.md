# Page filters do not cross sections

Filter state lives in the URL, and links used `queryParamsHandling="merge"` to keep it there. That carried the global filters — `project`, `environment`, `range` — from page to page, which is the point. It also carried every page-local filter, and the pages share key names: `query` is a title search on Issues, a body search on Logs and a transaction-name search on Traces and Performance; `sort` is a different whitelist on Issues and on Performance; `release` is a chip on Logs and a select on Performance. A search typed on Issues silently narrowed Logs, and `sort=count` chosen on Issues re-ranked the Performance leaderboard by something else the same word names there.

We split links in two. A link **into another section** (Issues, Logs, Traces, Performance, Releases, Uptime) carries only the global filters plus whatever it names itself, built by `GlobalFilters.linkParams(extra)` and bound to `[queryParams]` with no merge. A link **within a section** — a list to its own detail page and back, the Settings tabs, an Uptime day stripe — still merges, so "← Issues" returns to the list as it was left.

The same collision existed one level down: the Performance leaderboard named a Transaction Group's Project in `project`, the global multi-select's own key (ADR 0009), so opening a group narrowed the global Project filter to that group's Project and left it narrowed. The group's identity now travels as `group_project`.

## Considered options

- **Keep merging everything and give each page its own key names** (`issue_sort`, `log_query`, …). Removes the misreadings but not the carry-over: a URL accumulates the filters of every page visited, and each reactivates on return with nothing on the page that was left to say it is still set. It also renames every existing shared link.
- **Carry the search text between Traces and Performance**, since both search by transaction name. A real convenience, and an exception to a rule that is otherwise one sentence; the Performance detail page's "Slow Traces" link already carries the name explicitly, which is the case that matters.
- **Global only.** Chosen. No URL key is renamed except the group identity, so shared links keep working, and clicking a section's own nav link becomes the way to reset its filters.

## Consequences

- **A drill-down link has to say what it means.** "Open in Logs" names `trace_id`; the Performance detail's Traces links name `query`, the duration band and `release`. A link that relied on a param riding along now loses it, by design.
- **A link to a Trace's log records drops the global filters.** "Logs in this trace" names only `trace_id` and `range=all` (`traceLogsParams` in `core/log-context.ts`), not `GlobalFilters.linkParams`. A Trace can span several Projects, Environments and hours, so carrying the header's filters would hide part of the Trace behind a link that promises all of it. The Trace detail link still carries them, because that page ignores them.
- **A Release's Issue count link drops the Environment and the range.** It names the Project, the Release, every status and `range=all` (`releaseIssuesParams` in `core/issue-list.ts`), not `GlobalFilters.linkParams`. The count covers every Issue with a retained Event on the Release, whatever its status, Environment or age, so carrying the header's filters would open a list shorter than the number that was clicked. Once the count follows the header's Environment (ADR-0060), the link carries it too.
- **Page-local keys may collide across sections** and need no prefix, because no link carries one section's keys into another.
- **`group_project` falls back to `project`** when absent, so links to a Transaction Group shared before this change still open. A legacy link also still sets the global Project filter, as it always did.
- **Within a section the URL still accumulates** — a Traces detail URL carries the list's `has_errors`. That is what makes "back" restore the list, and it ends at the next nav click.

## Back links

- **A detail page's link back to its list merges**, clearing only the detail's identity params (a Transaction Group's `group_project`, `name` and `op`), so the list returns as it was left.

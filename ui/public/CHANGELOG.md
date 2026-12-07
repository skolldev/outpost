# Changelog

## 0.3.0 — 2026-12-07

### Added

- Coding agents can now read an uptime monitor's incident history and the failed checks behind it, such as the status code and what the URL answered.
- Issues and issue pages now have keyboard shortcuts, listed under ?, such as j and k to move between issues and r to resolve.
- When a search in Issues finds nothing, it now shows what it searched, such as “in the last 14 days”, and offers Clear search or Search all statuses.
- An issue's page and Releases now keep the shown event or release in the URL, so Back and shared links return to it.
- The Issues list and an issue's page now show the issue's project when more than one project is in view.
- An issue's page now has a button that copies the event ID.
- Issues now shows the full date and time when you hover over a relative time, such as 5d ago.
- The Issues list can now be sorted by first seen, and issues first seen in the last hour show a “new” badge.
- Issues can now be resolved and muted from the Issues list, one at a time or several at once, and any status change can be undone for 10 seconds.
- Environment and release tags on an issue's event now link to Issues in that environment and to that release.
- Coding agents can now sort issues by first seen and read an issue's first and last release and its event counts over a time range.
- Issue pages now show a strip of events across the selected time range, how many users were affected, and the releases the issue was first and last seen in.

### Changed

- Uptime monitor latency now measures how long a URL takes to start responding, no longer how long its whole response takes to download.
- Browser tabs now show the page you are on, such as an issue's title on its page.
- Level badges on Issues and Logs now show warning as WARN, err as ERROR and information as INFO.
- The Issues list now shows Users as not reported, instead of 0, when an issue's events carried no user.
- An issue's page now links to Logs even when the event has no trace, and each row in Logs around this event opens that log record on Logs.
- An issue's stack trace now folds each run of vendor frames into one row, replacing the Show vendor frames checkbox.
- Resolve and Mute on an issue's page now explain what they do in a tooltip.
- The header and the Issues pages now fit narrow windows, such as a laptop split screen, instead of scrolling sideways.
- When you upgrade, ignored Issues become muted and keep dropping their new events. Ignore is now Mute, which keeps storing new events, while dropping them is now a separate action in the ⋯ menu.

### Fixed

- The average latency in the uptime stripes now counts only successful checks, so a day with timeouts no longer looks slow.
- On an issue's page, a failed Resolve or Mute now shows an error instead of failing without a word.
- Issues, Logs and Traces now say when something fails to load and offer Try again, instead of showing nothing or loading forever.
- The header, Releases, Performance and the Settings pages no longer freeze when one of their lists fails to load, such as the token list under Settings → API tokens.
- The Muted tab on the Issues page, formerly Ignored, now lists every muted Issue whatever the time range, including ones with no recent events.
- Long breadcrumbs on an issue page now expand to show their full text and data.

## 0.2.0 — 2026-12-05

### Added

- API tokens can now expire. New personal tokens default to 90 days.
- Settings → API tokens now shows when each token was last used.
- Projects now accept Log Records from OpenTelemetry SDKs and Collectors over OTLP/HTTP. Settings → Projects shows the endpoint and header to configure.
- Issues can now be ignored from the Issue page, which stops Outpost storing their new Events.

### Changed

- API clients must now update notification channels with PUT, sending the whole channel. PATCH no longer works.
- API clients must now update uptime monitors with PUT, sending the whole monitor. PATCH no longer works.
- Incident started and Incident resolved notifications now link to the Uptime Monitor's page instead of the Uptime list.
- The Traces page now loads faster on installations with large numbers of transactions.

### Fixed

- Stack frames your SDK excludes from your app now stay marked as vendor after source maps are applied.
- Issues now recognise your own code in JavaScript stack traces from apps whose code isn't in a `src` folder, such as Next.js apps.
- The get_issue_context MCP tool no longer returns log records written after the Event.
- The Slow Traces and Typical Traces links on a Transaction Group now list only that group's Traces.
- Searching Issues, Logs, Traces or Performance for text with %, _ or \ in it, such as 100%, now matches those characters exactly.

## 0.1.0 — 2026-12-02

### Added

- When a link takes you to Traces, for example from a release, the filters it applied now appear as removable chips.
- Each uptime monitor now has its own page with a timeline of incidents and the reason each check failed, such as a timeout or a TLS error.
- Outpost now accepts events from the Sentry JavaScript SDK v11, including the streamed spans it sends by default.
- Outpost now has a What’s new page in the account menu, with a dot on your email when there are changes you haven’t seen.
- Outpost now serves Issues, Logs, Traces and uptime to coding agents over plain HTTP, for agents that cannot use MCP. To set it up, create an API token with telemetry:read and follow the "Can't use MCP?" steps shown with the token.
- Projects can now be given a name when they are created and renamed later in Settings → Projects.
- Admins can now reset another user's password from Settings → Users, which creates a single-use link that expires after 24 hours.
- Outpost now has a dark mode, which you can switch on from the button next to your email.
- The account menu now shows which Outpost version is running.

### Changed

- An uptime check that fails is now retried once, so a single dropped connection or slow response no longer counts against the monitor.
- The Issues list loads faster on installations with a long event history.
- The uptime overview loads faster, especially for monitors with a long check history.
- Lists, tables and charts stay on screen while a filter change loads new results, instead of blanking out.
- Relative time ranges such as Last hour now move up to the current time when you switch pages, instead of staying frozen at the moment you picked them.
- A day where at least 99.9% of uptime checks passed now shows green in the uptime stripes instead of orange.
- Uptime monitors and notification channels are now added and edited in a dialog.
- API tokens are now created in a dialog from the New token button in Settings → API tokens.
- Uptime now shows only the monitors in the projects and environments selected at the top of the page.
- When you upgrade, Outpost renames any project whose name clashes with an older one by adding its slug, such as Frontend (admin-web). Project names must now be unique, ignoring letter case.
- Projects are now created and edited in a dialog.
- Admins now add users from Settings → Users with an invitation link that works once, for 7 days, instead of choosing a password for them.

### Fixed

- Opening a transaction group from Performance no longer changes your project filter.
- Searches, sort orders and filters no longer carry over when you follow a link from one section to another, such as from Issues to Logs.
- Outpost now starts correctly when the server's time zone is not UTC.
- The Save data retention button no longer sits right against the Permanent deletion notice in Settings.
- Creating a project with a slug that is already taken now says so on the Slug field, instead of failing with a generic error.
- The log volume chart on the Logs page no longer makes the page jump when it first loads.
- The duration at the end of a long span in a trace's waterfall is now readable on top of the bar.
- The Data retention settings no longer jump when they finish loading.

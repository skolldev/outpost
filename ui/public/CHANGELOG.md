# Changelog

## 0.6.1 — 2026-12-23

### Changed

- Screen readers now announce status changes on the Issues list and Undo on both the list and the Issue page.

### Fixed

- Outpost now exits when it runs out of memory. **Make sure its container has a restart policy** so it starts again automatically.
- Deleting a project now removes its logs, transactions and spans. Upgrading also removes logs, transactions and spans left behind by previously deleted projects.
- Outpost no longer drops events, logs, transactions or spans containing a NUL character. It stores the character as `�`.
- Outpost limits open connections based on available memory, so bursts of telemetry are less likely to crash a small server. It also handles large backlogs and simultaneous large errors more reliably.
- Data retention no longer changes an Issue's level when older events are deleted.
- Changing environments on an Issue opens the latest matching event. Newer, Older and Latest now respect the selected environments.
- Issue status changes and Undo now stay in sync when you switch between an Issue and the list. You can retry a failed Undo.
- Uptime monitors now show when data is loading and no longer report an incident-free day before its data arrives.
- Failed uptime checks stay hidden when dismissed and no longer carry over when you switch days. If checks fail to load, the monitor stays visible and offers Try again.

### Security

- Outpost checks the project key before processing an envelope and no longer retains excessively long invalid keys. Both changes prevent memory exhaustion.
- Outpost rejects large unauthenticated requests and no longer retains unknown request field names on public pages, preventing memory exhaustion.
- Concurrent sign-ins and requests for many different page addresses can no longer exhaust Outpost's memory.

## 0.6.0 — 2026-12-21

### Added

- Select a version on Releases to see its artifacts and open its Issues, Logs and Performance. Compare it with an earlier release to see New, Returning and Ongoing Issues and which Issues were absent from the selected release.
- Each release shows when Outpost first received telemetry from it in each environment. On Releases, First seen is now called Created because a source map upload can create a release before deployment.
- With one project selected, filter Issues by Release and environment to find Issues that occurred on that release in that environment. The time range applies to events on the selected release.
- Uptime incidents now show the date and time of the first failed check. Use View logs, View issues or View traces to investigate the period from shortly before that failure until recovery.
- In Settings → System health, admins can check whether ingest is keeping up, how large the database is and whether the last data retention run succeeded.
- The server log now records sign-ins, refused API tokens, Incidents, data retention runs, failed notification deliveries and admin changes to Projects, users and tokens.

### Changed

- In burst benchmarks with the default worker settings, Outpost stored **2.2× as many log records per second**, up from about 42,000 to 92,000.
- In burst benchmarks, Outpost stored **3.2–4.6× as many small error events per second**, depending on how the SDK framed each event. With 12–18 million events already stored, the highest sustained rate measured rose from 4,000 to 6,000 errors per second.
- Agents and scripts that read recent releases from `list_projects` **must now read each release’s `version` field**. Each release also reports when Outpost first saw it in each environment.
- `list_issues` now returns only Issues seen on the selected release in the selected environments within the time window.
- The Issues count on a release’s page now follows the environments selected in the header. On Releases, selecting the count opens exactly the Issues it counts.
- Logs now keeps the time window selected on its chart when you switch projects or environments.

### Fixed

- **After upgrading, some open JavaScript Issues may appear once more as new Issues.** After that, the same error no longer opens a new Issue on each release when a filename hash contains a dash, as in `chunk-D-6wp3BR.js`.
- Issues now shows the error message and stack trace for exceptions sent by the Go SDK. Exceptions from different locations in your code open separate Issues.
- Uptime monitors no longer miss failed checks when a site’s response contains a NUL character.
- The sign-in page no longer reports invalid credentials when the server fails or is unreachable. If Outpost is restarting, you can retry instead of signing in again.
- The setup instructions in Settings → Projects and on the empty Logs page now work with version 11 of Sentry’s Angular SDK. They also explain that Spring Boot apps need `sentry-logback` to send logs.

## 0.5.0 — 2026-12-17

### Added

- Traces from OpenTelemetry exporters sent over OTLP/HTTP now show up in Traces and Performance. See Settings → Projects for setup.
- Outpost now has a terminal interface for triaging Issues and following live logs. Start it with `npx @skolldev/outpost` (requires Node 22.19 or newer).
- The trace waterfall now has a time axis, collapsible spans and log markers that link to their log record in Logs.
- Traces now link to their Releases and Logs, and the Traces list links to Performance.
- Performance now shows when each Transaction Group was last seen, and a group's page links to its Traces with errors.
- Pages can now use the full width of wide screens. Choose Full width under Page width in Preferences.

### Changed

- Traces with errors now open on the earliest error. Press `e` to jump to the next one.
- Traces and Performance now work from the keyboard, such as j, k and Enter to open a row, and Traces works better with screen readers.
- Outpost's MCP tools now use much less of a coding agent's context. Several have new names, so update any prompts or permissions that use the old ones.

### Fixed

- A trace's page now shows the same duration and span count as the Traces list.
- Error markers now appear at the correct time, and errors without a matching span have their own lane.
- Fixed overlapping log markers, layout issues in narrow windows and stale data when switching between traces.

## 0.4.0 — 2026-12-10

### Added

- Agents can now list the attribute keys and values log records carry, with the new list_log_attributes tool.
- Logs now has a Context view of the log records 30 sec either side of a record, from every Project in its Environment, with level toggles and search. A log record opened from an Issue opens there.
- Logs can now hide records whose attribute has a given value, such as logger ≠ HikariPool-1. Records without that attribute stay in the list.
- Logs now work from the keyboard, listed under ?, such as j and k to move between log records, 1 to 6 to show or hide levels, f to add a filter and l for live tail, and screen readers read each record as you move.
- A new Preferences page in the account menu sets the Logs volume chart to full, a slim strip or hidden. Preferences are saved in this browser only.
- Logs now shows each log record's Project when more than one Project is in view.
- An expanded log record on Logs now links to its Trace, its Release and the Issues with errors in the same Trace.
- The Logs volume chart now has a time axis that ends at now, marks stretches with no records, and can select a time window from the keyboard.

### Changed

- Empty states across Outpost, such as on Issues and Traces, now have a solid border instead of a dashed one.
- The Issues Status toggles now mark the picked status with the same blue outline as the Logs Level toggles.
- Add filter on Logs now opens a panel that suggests attribute keys and values from the selected time range, starting with the focused log record's.
- Logs now shows how many log records match your filters, such as 2,431 log records, in place of 100+, and says when the list reaches the oldest one.
- Expanded log records now list each field once, put sentry.* attributes last, and wrap the body between words.
- The Logs Level toggles now show each level's colour from the volume chart, mark the picked level clearly, and include an All toggle.
- Live tail on Logs now holds new records while you scroll down or read one, shows whether it is connected and when the last record arrived, and no longer clears the selected time window.
- “Logs in this trace” now shows every log record in the Trace, whatever filters you had set, and links back to the Trace.

### Fixed

- Undoing a resolve or mute on Issues no longer puts the issue back into a list you have since searched or filtered differently.
- When Logs finds nothing or fails to load, it now says why, such as which filter matched nothing or the HTTP status, instead of showing SDK setup steps.
- Trace and debug levels no longer share a colour, and in dark mode Fatal is now a deeper red than Error.
- Logs no longer loses its list of records on short windows or at 200% zoom, and below 1024px wide it shows the volume chart slim and leaves out the Environment column.
- The Logs volume chart no longer counts records from before the time range, stays visible when nothing matches, and names debug and trace records separately.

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

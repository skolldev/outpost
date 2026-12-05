# Changelog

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

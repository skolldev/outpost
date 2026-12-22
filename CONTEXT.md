# Outpost

Outpost provides easily deployed, on-premises observability for individuals and teams that do not need Sentry's breadth or operational complexity. It retains compatibility with robust Sentry SDKs for telemetry collection.

## Language

### Organization

**Installation**:
One deployed Outpost system and its shared data. It is the ownership boundary for all Projects, Outpost Users, API Tokens, and settings.
_Avoid_: Organization, tenant, workspace

**Outpost Version**:
The published version of Outpost software that an Installation runs. Operators move an Installation from one Outpost Version to a newer one by upgrading; it is unrelated to the Releases of the Projects that Outpost monitors.
_Avoid_: Release, Outpost release, build

**Project**:
One independently instrumented application component whose telemetry Outpost receives and organizes. A larger product may contain multiple Projects, such as a frontend and backend.
_Avoid_: Application, service (when referring specifically to a Project)

**Project Name**:
The human-readable label Outpost shows wherever it presents a Project. It is unique within the Installation regardless of letter case, and an Admin may change it at any time.
_Avoid_: Display label, display name, title

**Project Slug**:
The fixed, URL-safe identifier by which tools such as `sentry-cli` and the Agent API name a Project. It is chosen when the Project is created and never changes.
_Avoid_: Project name, handle

**Telemetry**:
Operational data received by Outpost from instrumented Projects, sent by Sentry SDKs or OpenTelemetry exporters.
_Avoid_: Uptime check

**Environment**:
A named deployment context within a Project from which telemetry originates, such as production, staging, or development.
_Avoid_: Stage

**Environment Name**:
The shared identity by which Environments in different Projects that carry the same name are grouped for cross-project filtering. The global environment filter selects Environment Names, not individual Environments, so choosing `production` matches every Project's `production` Environment at once.
_Avoid_: Environment (when referring to the cross-project name)

**Release**:
A named version of one Project, used to associate telemetry and debugging artifacts with the code that produced them.
_Avoid_: Deployment, Outpost Version

**First seen**:
For a Release in an Environment, the time of the earliest telemetry Outpost received for it. It says when Outpost first heard from that Release there, not when it was deployed, and it stays the same after that telemetry is no longer retained. A Release known only from an Artifact Bundle upload has none.
_Avoid_: Deployed at, deploy time, released at

**Release Comparison**:
One Release set against a baseline Release of the same Project, sorting each Issue seen on either into New, Returning, Ongoing, or Not seen on this Release. An Issue is New when it has no earlier Events, Returning when it has earlier Events but none on the baseline, and Ongoing when the baseline had it too. It is judged from retained Events only, and says so when too few remain to tell New from Returning.
_Avoid_: Regression report, fixed (for an Issue not seen on this Release)

### Ingestion and Access

**Project Key**:
A revocable public credential that allows an SDK or OpenTelemetry exporter to send telemetry to one Project. A Project may have multiple Project Keys.
_Avoid_: API token, secret

**DSN**:
The SDK connection identifier that combines Outpost's ingestion endpoint, a Project's identity, and a Project Key so telemetry is routed to the correct Project.
_Avoid_: API token, secret

**OpenTelemetry exporter**:
Software that sends a Project's Log Records and Spans to Outpost over OTLP instead of through a Sentry SDK; may be an SDK's exporter or an OpenTelemetry Collector.
_Avoid_: OTel SDK, agent

**Sentry Compatibility**:
Outpost's ability to receive telemetry from Sentry SDKs and artifact uploads from `sentry-cli` through a supported subset of their protocols. It does not imply complete Sentry API or feature compatibility.
_Avoid_: Sentry clone, drop-in Sentry replacement

**Rejected Telemetry**:
Telemetry Outpost refused at its door, so the sender was told and can retry or give up: the ingest queue was full, the request was too large or unreadable, or its Project Key was not valid.
_Avoid_: Dropped, lost

**Dropped Telemetry**:
Telemetry Outpost accepted and then failed to store, after the sender was already told it succeeded. It should never happen, and it cannot be recovered. Events a muted Issue drops on purpose are Dropping new Events, not Dropped Telemetry.
_Avoid_: Rejected, discarded

**Discarded by SDK**:
Telemetry an SDK threw away before sending it, for example to sampling, a full buffer or backing off after a rejection, which Outpost learns of only because the SDK reports the counts.
_Avoid_: Dropped, rejected

**API Token**:
A named secret credential used by automation or developer tooling to perform explicitly scoped Outpost API actions. Every API Token is either a Personal Token or an Installation Token. It may carry an expiry, after which it no longer authenticates but stays listed until someone revokes it.
_Avoid_: Project key, DSN

**Personal Token**:
An API Token belonging to one Outpost User, which stops working the moment that account is deleted. A Member may create one for their own use.
_Avoid_: User token, developer token

**Installation Token**:
An API Token belonging to the Installation rather than to any Outpost User, so it outlives whoever created it. Only an Admin may create one.
_Avoid_: Admin token, service account

**Scope**:
A named permission carried by an API Token that determines which Outpost API actions it may perform.
_Avoid_: Role, permission level

**Outpost User**:
A person with an account that can sign in to Outpost.
_Avoid_: User, application user

**Application User**:
An end user of an instrumented Project who is identified in an Event.
_Avoid_: User, Outpost user

**Admin**:
An Outpost User who can manage installation-wide resources and settings, including Projects, Project Keys, Uptime Monitors, Installation Tokens, Outpost Users, and data retention.
_Avoid_: Administrator

**Member**:
An Outpost User who can inspect telemetry, change Issue status, and create Personal Tokens for their own use, but cannot manage installation-wide resources or settings.
_Avoid_: Read-only user

**Invitation**:
A single-use, expiring grant from an Admin that lets whoever holds it create one Outpost User with the role the Admin chose, supplying their own email and password. It is not an Outpost User until it is redeemed, and an Admin may revoke it before then.
_Avoid_: Invite link, signup token, registration code, pending user

**Session**:
A period of authenticated access granted to an Outpost User at sign-in. It expires on its own schedule and outlives changes to the account it was granted to.
_Avoid_: Login, cookie, token

**Password Reset**:
A single-use grant, valid for 24 hours, that an Admin mints for one existing Outpost User and that lets whoever holds it set that user's password. Redeeming it is recorded on the account, and it leaves existing Sessions working.
_Avoid_: Reset token, recovery link, forgot-password link

### Terminal Access

**Outpost TUI**:
The terminal interface an Outpost User keeps open beside other work to notice new Issues, follow Log Records as they arrive, and change Issue status. It covers Issues and Log Records only, by design; everything else is done in the browser.
_Avoid_: CLI, console, terminal client

### Agent Access

**MCP Surface**:
The endpoint through which Outpost offers its telemetry to AI agents as a set of Tools, reached with an API Token carrying the read Scope.
_Avoid_: MCP server (which implies a separate deployable), AI integration

**Agent API**:
The plain-HTTP endpoints through which Outpost offers the same Tools as the MCP Surface, for agents that cannot use MCP. Reached with the same API Token and Scope. It is not a stable public API for scripts.
_Avoid_: Public API, REST API

**Tool**:
One operation an agent may invoke over the MCP Surface or the Agent API, such as retrieving an Issue together with its Event, stack, surrounding Log Records and Trace. A Tool reports received telemetry; the calling agent draws the conclusions.
_Avoid_: Endpoint, function, command

### Operations

**Data Retention Policy**:
The optional installation-wide limit on how long Outpost retains Events, Log Records, Transactions, and Spans. An Issue ceases to exist when none of its Events remain, unless it is muted: a muted Issue survives with no Events so that muting it is not forgotten.
_Avoid_: Uptime retention

### Error Monitoring

**Issue**:
A Project-scoped group of error Events that Outpost considers occurrences of the same underlying failure.
_Avoid_: Bug, incident

**Issue status**:
Whether an Issue still needs attention: unresolved, resolved, or muted. An Event reopens a resolved Issue. A muted Issue is one known to be noise: it stays out of the unresolved list and is never reopened, but its Events are still stored unless it drops new Events. Unmuting returns it to unresolved.
_Avoid_: Ignored, suppressed, snoozed, archived

**Dropping new Events**:
A choice, made only for a muted Issue and confirmed separately, that Events with its Fingerprint are discarded at ingest instead of stored. Outpost counts what it dropped and when the last dropped Event occurred, but the dropped Events themselves cannot be recovered. Unmuting an Issue stops it dropping.
_Avoid_: Ignoring, filtering, discarding (as the name of the choice)

**Triage**:
Deciding what an Issue needs by changing its Issue status: resolving it, muting it, or reversing either. Dropping new Events is part of Triage too, but always a separate, confirmed choice.
_Avoid_: Handling, processing

**Event**:
One captured error or error-like occurrence belonging to exactly one Issue and one Project.
_Avoid_: Telemetry item, log

**Fingerprint**:
The grouping identity used to decide whether two Events belong to the same Issue within a Project.
_Avoid_: Signature, hash

**Culprit**:
Outpost's best available label for the transaction or code location most closely associated with an Issue.
_Avoid_: Root cause

**Attachment**:
A file sent alongside an Event to provide additional debugging context for that specific occurrence.
_Avoid_: Artifact

### Tracing and Logs

**Trace**:
A series of causally connected operations identified by one Trace ID, showing how an activity flows across one or more Projects. It is composed of Transactions and Spans and may correlate related Events and Log Records.
_Avoid_: Request (when the operation crosses more than one request)

**Transaction**:
A single instance of an activity a Project measures within a Trace, such as a page load, navigation, request, or asynchronous task. It may contain child Spans and need not be the root of the whole Trace. SDKs that stream spans send it as a segment span rather than a `transaction` item; both are the same Transaction. An OpenTelemetry exporter sends neither; Outpost treats one of its Spans as a Transaction when it has no parent, its parent is in another process, or it handles an incoming request or message.
_Avoid_: Database transaction, business transaction

**Transaction Group**:
The recurring activity that Transactions sharing a Project, name, and op are instances of. Its duration statistics describe the Transactions Outpost received, which is a sample of real activity whenever a Project's SDK samples traces.
_Avoid_: Endpoint, route, operation, transaction

**Span**:
An individual timed operation within a Trace, such as a database query, HTTP request, or UI rendering task. It records duration and may carry attributes that provide debugging context.
_Avoid_: Transaction

**Trace waterfall**:
The tree of a Trace's Transactions and Spans drawn on one time axis, keyed by `span_id`, with the Trace's errors and Log Records marked at their times. Its time window runs from the first to the last thing received for the Trace, not just the Spans.
_Avoid_: Span waterfall, span tree, timeline (the Log Timeline is a different chart)

**Log Record**:
One timestamped logging occurrence emitted by a Project, containing a severity, message body, and optional attributes. It may be correlated with a Trace or Span.
_Avoid_: Log (for one occurrence), log entry

**Attribute**:
A named value attached to a Span or Log Record that adds operational context, such as an HTTP method, database operation, or cart value.
_Avoid_: Metadata

**Attribute Key Catalog**:
The list of Attribute keys each Project's Log Records have carried, with when each was last seen and how many records carried it. It is kept as Log Records arrive and lists keys for Add filter and for agents. Values are not catalogued; they are sampled from recent Log Records when asked for.
_Avoid_: Key index, schema

**Attribute Filter**:
A condition on one Attribute of a Log Record: either the Attribute equals a value, or it does not. Equality is exact and reads values as text, so `42` matches the number and the string. A Log Record without the Attribute does not equal any value, so it passes every "does not equal" filter on that key. A key carries either one equality filter or any number of "does not equal" filters, never both. Environment, Project and level are not Attributes and are not filtered this way.
_Avoid_: Facet, tag filter

### Uptime Monitoring

**Uptime Monitor**:
A Project- and Environment-scoped configuration that periodically probes one URL to measure its availability and latency.
_Avoid_: Check, incident

**Uptime Check**:
The result of one scheduled probe performed by an Uptime Monitor, recording whether it succeeded, its latency, and any HTTP status. A failed probe is retried once before the Uptime Check is recorded, so a failed Uptime Check means the retry failed too; it records the retry's Failure Kind and what the probed URL answered. Its latency is the time from sending the request until the probed URL's final response began, after any redirects, not counting the time to download the response body; for a failed Uptime Check it is the time until the probe failed.
_Avoid_: Probe, probe failure, incident

**Failure Kind**:
The category of reason an Uptime Check failed: DNS resolution, connection refused, TLS, timeout, an HTTP error status, or other.
_Avoid_: Error type, failure reason

**Incident**:
A suspected service disruption associated with one Uptime Monitor, recognized after three consecutive failed Uptime Checks and ended by the next successful one. Its downtime is measured from recognition, though the failed Uptime Checks that led up to it belong to it.
_Avoid_: Issue, outage

**First failure**:
The earliest retained failed Uptime Check belonging to an Incident. It precedes the Incident's opening and is unavailable when that Uptime Check is no longer retained.
_Avoid_: Outage start

### Notifications

**Notification Channel**:
An Admin-configured destination that tells Outpost where and when to announce trigger occurrences, combining a delivery type, a destination URL, the triggers it fires on, and the Projects it covers.
_Avoid_: Alert, alert rule, webhook

**Notification**:
One message sent to one Notification Channel about one trigger occurrence, such as a new Issue or an Incident starting or resolving.
_Avoid_: Alert, webhook call, toast, user feedback message

### Source Reconstruction

**Artifact Bundle**:
An uploaded collection of source maps and minified source files for one Project Release, used to reconstruct original source locations in Events.
_Avoid_: Source map (for the whole bundle)

**Artifact**:
A source map or minified source file contained in an Artifact Bundle and used to reconstruct original source locations.
_Avoid_: Artifact bundle, file

**Debug ID**:
An identifier shared by a minified source file and its source map, allowing Outpost to match an Event's stack frames to the correct Artifacts independently of filenames.
_Avoid_: File name, release version

**Symbolication**:
The reconstruction of an Event's generated or minified stack frames into original source locations and function names using matching Artifacts.
_Avoid_: Deobfuscation

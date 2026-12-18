# Release evidence is kept per Environment and never concluded from

A reader investigating a [[Release]] asks two things Outpost could not answer: which [[Issue]]s happened on this Release in this [[Environment]], and when the Release was [[First seen]] there. Outpost stored Issue × Release and Issue × Environment separately, so filtering by both returned an Issue seen on the Release in staging and in production on some other Release. And the only date on a Release was `created_at`, which a source map upload can set before anything ships (ADR-0056).

We keep both kinds of evidence per Environment, and report them without drawing the conclusion (ADR-0014).

- **One rollup per Issue, Release and Environment** replaces `issue_release_stats`, holding the first and last Event time and the Event count. The `release` and `environment` filters on the Issue list then intersect exactly, and a range applies to the Issue's last Event on the filtered Release, not to the Issue as a whole. Like the rollup it replaces, it is rebuilt from retained Events when the [[Data Retention Policy]] deletes some.
- **A [[Release Comparison]] is judged from retained Events only.** An Issue seen on the Release is New, Returning or Ongoing against a baseline Release. When retention has already deleted Events from before the baseline was First seen, New and Returning cannot be told apart, and the Issue is shown as "No earlier Events retained". An Issue on the baseline but not on the Release is "Not seen on this Release", never "Fixed". Categories follow Events, not Issue status.
- **Volume is shown as raw Event counts beside each Release's first and last seen times.** No rate is derived: during a gradual rollout the new Release serves a fraction of the traffic, and events per hour would mislead precisely.
- **First seen is recorded at ingest, per Release and Environment, from the telemetry's own timestamp**, across Events, Transactions and Log Records. The earliest wins, so late telemetry can move it back. It is kept after the telemetry behind it is no longer retained. The upgrade backfills it from stored telemetry, and a Release whose early telemetry was already deleted gets none. Stored rows cannot show what was deleted, so while the [[Data Retention Policy]] is enabled the backfill skips every Release created before the retention period began, in all its Environments. It marks each of them, and ingest never records a First seen for a marked Release: its next telemetry would otherwise set one at about the time of the upgrade.
- **Both backfills ship in the same [[Outpost Version]]**, so an operator sits through one long upgrade. They stay separate tables because they answer different questions: one is about Issues, the other about any telemetry.

## Considered options

- **Keep the two separate rollups and document that the filters are independent.** No migration. Rejected: a gradual rollout is the case a Release filter exists for, and it is the case this answers wrongly.
- **First seen from the time Outpost received the telemetry.** It can never be early. Rejected: every client that was offline pushes it late, a lag of four minutes already led agents to read an error as preceding its Release (#552), and the backfill only has telemetry timestamps to work from.
- **Moving First seen forward as retention deletes telemetry.** Keeps it derivable from stored rows. Rejected: every old Release would appear to start on the retention boundary.
- **A "Fixed" category and an events-per-hour rate.** Both are what a reader wants to know. Rejected as conclusions the evidence does not support.

## Consequences

- **First seen can be up to 30 days early.** Ingest accepts a timestamp up to 30 days before the time it was received (`Timestamps.clamp`), so one client with a wrong clock can drag First seen back that far, and a minimum never recovers.
- **First seen is not derivable from stored telemetry** once retention has passed it. Rebuilding the table from scratch loses it for old Releases.
- **Baselines are ordered by First seen, not `created_at`**, so a Release with no telemetry cannot be a baseline or have one chosen for it by default.
- **The upgrade reads every partition of `event`, `txn` and `log_record` once.** As with V10, it is not batched: a half-filled rollup answers wrongly, not slowly.
- **Agents get First seen in `list_projects` and the exact filters on `list_issues`, and no comparison Tool.** The categories can be derived from two calls; a Tool would need the kind of evidence #493 gathered.

---
title: "Issues: grouping, status, muting and dropping"
description: How Outpost groups errors into Issues, what each Issue status means, and the difference between muting an Issue and dropping its new Events.
sidebar:
  label: Issues
  order: 3
---

Outpost groups the errors a Project sends into Issues, so that a failure that happens a thousand times
is one thing to look at.

## Events

An Event is one error, or error-like message, that a Sentry SDK captured. It belongs to one Project and
one Issue. It keeps everything the SDK sent, such as the stack trace, breadcrumbs, request and tags.

### Application Users

An Application User is a user of your application whom an Event identifies. Outpost counts them
for each Issue. They are not people who can sign in to Outpost.

Outpost identifies an Application User by the first of these fields that the Event's `user` has: `id`,
`email`, `username`, then `ip_address`. Two Events with the same value count as the same Application
User. An Event without any of them counts towards no Application User.

Set the user in the SDK, for example with `Sentry.setUser({ id: "42" })`. An id is the steadiest
choice, because an email address can change and many users can share an IP address.

### Attachments

An Attachment is a file the SDK sent with one Event, such as a screenshot of the app when the error
happened. It is kept with that Event, up to a [size limit](/docs/reference/limits/#ingest).

## Issues

An Issue is a group of Events in one Project that Outpost considers the same failure. The same error in
two Projects is two Issues.

The Issue list shows how many Events each Issue has, how many Application Users they affected, and when
the first and the last arrived.

### Fingerprints

Outpost groups Events by their Fingerprint. Every Event gets one when it arrives. Events in a Project with the same Fingerprint
belong to the same Issue. Outpost takes the first of these that the Event has:

1. The `fingerprint` the SDK sent. `{{ default }}` in it stands for the Fingerprint Outpost would
   otherwise compute.
2. The exception type and the in-app stack frames. The exception message is left out, so an error
   whose message contains an id still groups as one Issue. With no in-app frames, all frames are used.
3. The message, with ids, numbers and hex values masked.

Frames are compared in a form that survives a rebuild. Content hashes in bundle file names and
generated Java lambda and proxy class names are left out.

An Event stays in the Issue it was grouped into. Changing how a Project groups, for example by sending
a `fingerprint`, affects only Events that arrive afterwards.

### Culprit

The Culprit is the label under an Issue's title. It is the `transaction` the SDK named, such as a
route. Without one, it is the newest in-app stack frame, which is where the error was thrown. It is
taken from the latest Event, and it is a location, not a cause.

### Symbolication

A browser bundle is minified, so its stack frames point into generated code. Symbolication turns them
back into your source files, lines and function names, using source maps uploaded for the
[Release](/docs/learn/projects-environments-releases/#releases).

#### Artifact Bundles

`sentry-cli` uploads the source maps and minified files of a Release as an Artifact Bundle. Each file
in it is an **Artifact**.

#### Debug IDs

`sentry-cli sourcemaps inject` gives each minified file and its source map a shared Debug ID. Outpost
matches frames to Artifacts by Debug ID, so file names do not matter.

Outpost symbolicates an Event when it arrives, before it computes the Fingerprint. When source maps
arrive later, it symbolicates the Release's stored Events again, but they stay in their Issues. Upload
source maps before the Release sends errors, or its first Events may group differently from the rest.

Java and other server stack traces arrive readable and need no source maps.

## Issue status

Every Issue has one of three statuses:

| Status         | Means                                      | When an Event arrives                   |
| -------------- | ------------------------------------------ | --------------------------------------- |
| **unresolved** | it needs attention                         | it is stored                            |
| **resolved**   | someone believes it is fixed               | it is stored and reopens the Issue      |
| **muted**      | it is known noise that is not worth fixing | it is stored, and the Issue stays muted |

You change the status with **Resolve**, **Unresolve**, **Mute** and **Unmute** on an Issue. Unmuting
makes an Issue unresolved. Outpost does not record who changed
a status.

### Muting

A muted Issue leaves the unresolved list, and new Events never reopen it. Its Events are still stored
and counted, so you can still see how often it happens.

The **Muted** list shows every muted Issue, whatever time range is selected. Muting is a decision, not
something that happens in a time range.

### Dropping new Events

A muted Issue can also drop new Events: Outpost then discards its Events when they arrive instead of
storing them. It counts how many it dropped and when the last one happened, but the dropped Events
cannot be recovered.

Choose **Drop new events…** on an Issue and confirm. That also mutes the Issue. Unmuting stops the
dropping. Only the browser offers this, because it loses telemetry.

Use it for an error that is so frequent that storing it costs more than it tells you. Mute everything
else.

## Notification Channels

A Notification Channel sends a message, a Notification, when something happens. It has a type, a
URL, the triggers it fires on, and the Projects and Environment Names it covers. It is set up under
**Settings → Notification channels**.

The triggers are:

- **[A new Issue](/docs/reference/webhook-payloads/#new_issue)**: the first Event of an Issue arrived.
  Further Events do not notify, and neither does an Event that reopens a resolved Issue.
- **[An Incident started](/docs/reference/webhook-payloads/#incident_started)** or
  **[was resolved](/docs/reference/webhook-payloads/#incident_resolved)**, for an
  [Uptime Monitor](/docs/learn/projects-environments-releases/#uptime-monitors).

A channel posts to Microsoft Teams, or as generic JSON to your own receiver. Delivery is best effort: a
Notification that cannot be delivered is not sent again later.
[Webhook payloads](/docs/reference/webhook-payloads/) describes both formats and the retries.

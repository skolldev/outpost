---
title: Error grouping and fingerprints
description: How Outpost decides whether two events belong to the same issue and what changes when a build or message changes.
sidebar:
  order: 3
---

Two checkout errors mention different orders. If both have the same exception type and the same
application frames, Outpost usually puts them in one issue. The order number in the exception
message can change without changing the fingerprint.

## Events

An event is one error, or error-like message, that a Sentry SDK captured. It belongs to one project and
one issue. It keeps everything the SDK sent, such as the stack trace, breadcrumbs, request and tags.

### Application users

Outpost counts the people affected by each issue. It looks at the event’s `user` fields in this order:
`id`, `email`, `username`, then `ip_address`. Events with the same first available value count as one
user. If all four fields are missing, the event doesn’t contribute to the user count.

Use a stable ID when you can, for example `Sentry.setUser({ id: "42" })`. Email addresses can change,
and many people can share an IP address.

### Attachments

An attachment is a file the SDK sent with one event, such as a screenshot of the app when the error
happened. It is kept with that event, up to a [size limit](/docs/reference/limits/#ingest).

## Issues

An issue is a group of events in one project that Outpost considers the same failure. The same error in
two projects is two issues.

The project sets the boundary. An environment or release change alone does not split an issue.
A failure in staging and another in production can belong to the same issue.

### Fingerprints

Outpost groups events by their fingerprint. Every event gets one when it arrives. Events in a project with the same fingerprint
belong to the same issue. Outpost takes the first of these that the event has:

1. The `fingerprint` the SDK sent. `{{ default }}` in it stands for the fingerprint Outpost would
   otherwise compute.
2. The exception type and the in-app stack frames. The exception message is left out, so an error
   whose message contains an id still groups as one issue. With no in-app frames, all frames are used.
3. For an event without a recognized exception, the message with numbers, UUIDs and long
   hexadecimal values masked. For example, `Order 42 missing` and `Order 87 missing` match.

Outpost compares the module or file name and the function name of each frame in order.
Line numbers, content hashes in bundle names and generated Java lambda and proxy suffixes
do not affect the comparison. A different call path can separate two otherwise identical errors.

An event stays in the issue it was grouped into. Changing how a project groups, for example by sending
a `fingerprint`, affects only events that arrive afterwards.

### Culprit

The culprit is the location shown under an issue's title. Outpost uses the latest event's
`transaction`, such as a route. Without one it uses the newest in-app frame, falling back to
the newest available frame. The label can change when a new event joins the issue.

### Symbolication

Outpost applies available source maps before grouping browser errors. Uploading a map later can
improve the stack trace without moving the event to another issue.
[How symbolication affects grouping](/docs/learn/releases-and-symbolication/#when-the-map-arrives)
explains why upload timing matters.

<a id="artifact-bundles"></a>
<a id="debug-ids"></a>

[Artifact bundles](/docs/learn/releases-and-symbolication/#artifact-bundles) contain the build files.
[Debug IDs](/docs/learn/releases-and-symbolication/#debug-ids) pair the files with their maps.

## Issue status

A matching event reopens a resolved issue. The [issue lifecycle](/docs/learn/issue-lifecycle/)
explains how status affects future occurrences.

<a id="muting"></a>
<a id="dropping-new-events"></a>

[Muting and dropping events](/docs/learn/issue-lifecycle/#muting-and-dropping-events) affect what
Outpost keeps for a known fingerprint.

## Notification channels

Only a newly created issue triggers **New issue**. [Notification delivery](/docs/learn/notification-delivery/)
explains which channels receive it.

## Next

- [Issue lifecycle](/docs/learn/issue-lifecycle/)
- [Investigate an error](/docs/guides/using/investigate-an-error/)
- [Releases and symbolication](/docs/learn/releases-and-symbolication/)

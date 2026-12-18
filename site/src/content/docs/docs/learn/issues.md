---
title: "Issues: grouping, status, muting and dropping"
description: How Outpost groups errors into issues, what each issue status means, and the difference between muting an issue and dropping its new events.
sidebar:
  label: Issues
  order: 3
---

If the same error happens a thousand times, you see one issue with a thousand events.
To work through a real example, see [Investigate an error](/docs/guides/using/investigate-an-error/).

## Events

An event is one error, or error-like message, that a Sentry SDK captured. It belongs to one project and
one issue. It keeps everything the SDK sent, such as the stack trace, breadcrumbs, request and tags.

### Application Users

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

The issue list shows how many events each issue has, how many application users they affected, and when
the first and the last arrived.

### Fingerprints

Outpost groups events by their fingerprint. Every event gets one when it arrives. Events in a project with the same fingerprint
belong to the same issue. Outpost takes the first of these that the event has:

1. The `fingerprint` the SDK sent. `{{ default }}` in it stands for the fingerprint Outpost would
   otherwise compute.
2. The exception type and the in-app stack frames. The exception message is left out, so an error
   whose message contains an id still groups as one issue. With no in-app frames, all frames are used.
3. The message, with IDs, numbers and hex values masked.

Frames are compared in a form that survives a rebuild. Content hashes in bundle file names and
generated Java lambda and proxy class names are left out.

An event stays in the issue it was grouped into. Changing how a project groups, for example by sending
a `fingerprint`, affects only events that arrive afterwards.

### Culprit

The culprit is the label under an issue's title. It is the `transaction` the SDK named, such as a
route. Without one, it is the newest in-app stack frame, which is where the error was thrown. It is
taken from the latest event, and it is a location, not a cause.

### Symbolication

A browser bundle is minified, so its stack frames point into generated code. Symbolication turns them
back into your source files, lines and function names, using source maps uploaded for the
[Release](/docs/learn/projects-environments-releases/#releases).

#### Artifact Bundles

`sentry-cli` uploads the source maps and minified files of a release as an artifact bundle. Each file
in it is an **Artifact**.

#### Debug IDs

`sentry-cli sourcemaps inject` gives each minified file and its source map a shared Debug ID. Outpost
matches frames to artifacts by Debug ID, so file names do not matter.

Outpost symbolicates an event when it arrives, before it computes the fingerprint. When source maps
arrive later, it symbolicates the release's stored events again, but they stay in their issues. Upload
source maps before the release sends errors, or its first events may group differently from the rest.

For a browser build, [upload source maps from CI](/docs/guides/using/upload-source-maps/) before deployment.
Readable server stack traces need no source maps.

## Issue status

Every issue has one of three statuses:

| Status         | Means                                      | When an event arrives                   |
| -------------- | ------------------------------------------ | --------------------------------------- |
| **unresolved** | it needs attention                         | it is stored                            |
| **resolved**   | someone believes it is fixed               | it is stored and reopens the issue      |
| **muted**      | it is known noise that is not worth fixing | it is stored, and the issue stays muted |

You change the status with **Resolve**, **Unresolve**, **Mute** and **Unmute** on an issue. Unmuting
makes an issue unresolved. Outpost does not record who changed
a status.

### Muting

A muted issue leaves the unresolved list, and new events never reopen it. Its events are still stored
and counted, so you can still see how often it happens.

The **Muted** list shows every muted issue, whatever time range is selected.

### Dropping new Events

When you drop new events, Outpost keeps a count and the time of the last occurrence.
You can’t recover the discarded events.

In the browser, choose **Drop new events…** and confirm. This also mutes the issue.
Unmute it to start saving events again.

If you only want to hide a noisy issue, mute it. Drop new events only when you’re sure you won’t need
their stack traces, breadcrumbs or other details later.

## Notification Channels

You can [set up notifications](/docs/guides/using/set-up-notifications/) for new issues and uptime incidents.
Each channel has a destination URL, a message format and filters for projects and environments.

- **[New issue](/docs/reference/webhook-payloads/#new_issue)** fires only for the first event.
  A repeated error won’t trigger another notification, even if it reopens a resolved issue.
- **[Incident started](/docs/reference/webhook-payloads/#incident_started)** and
  **[Incident resolved](/docs/reference/webhook-payloads/#incident_resolved)** let you know when a
  [monitored service](/docs/guides/using/monitor-uptime/) goes down or recovers.

Outpost sends a Teams message or a JSON payload to your webhook. If all three delivery attempts fail,
you can see the failure in the channel’s history. See [Webhook payloads](/docs/reference/webhook-payloads/)
for message formats and retry details.

## Next

- [How traces and logs connect](/docs/learn/traces-and-logs/)
- [Investigate an error](/docs/guides/using/investigate-an-error/)
- [Reduce alert noise](/docs/guides/using/reduce-alert-noise/)

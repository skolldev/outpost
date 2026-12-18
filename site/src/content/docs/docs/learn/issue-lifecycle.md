---
title: Issue lifecycle
description: What happens when an error returns after a fix, when an issue is muted or when its events expire.
sidebar:
  order: 4
---

The first event with a new [fingerprint](/docs/learn/issues/#fingerprints) in a project creates
an unresolved issue. Later events with that fingerprint belong to the same issue. Its status
determines what happens when the error comes back.

## Issue status

| Current status | When another event arrives |
| --- | --- |
| Unresolved | Outpost stores the event and keeps the issue unresolved. |
| Resolved | Outpost stores the event and reopens the issue. |
| Muted | The issue stays muted. Outpost stores the event unless dropping is enabled. |

**Unresolve** and **Unmute** both return an issue to the unresolved list. Outpost does not record
who changed a status.

### Why did my issue reopen?

A resolved issue reopens when any event with its fingerprint arrives. Suppose you resolve a
checkout error after deploying a fix. An older client still running the previous build reports
it again. The issue reopens even though the new build may be working.
[Compare the releases](/docs/guides/using/investigate-a-regression/) before deciding the fix failed.

## Muting and dropping events

**Mute** removes an issue from the unresolved list and keeps recording its events. The **Muted**
list includes muted issues regardless of the time range.

**Drop new events…** also mutes the issue. Outpost keeps a count and the last occurrence time for
dropped events. Their stack traces, breadcrumbs and other details cannot be recovered.
**Unmute** resumes storage for future events.

## When history expires

Once the last stored event expires, an ordinary issue disappears. A muted issue survives, even
with no events left. Otherwise a known failure could return as a new issue after every cleanup.

A reopened issue keeps its identity. Only the creation of a new issue can trigger a
[new issue notification](/docs/learn/notification-delivery/#new-issues).

## Next

- [Distributed tracing](/docs/learn/distributed-tracing/)
- [Investigate an error](/docs/guides/using/investigate-an-error/)
- [Reduce alert noise](/docs/guides/using/reduce-alert-noise/)

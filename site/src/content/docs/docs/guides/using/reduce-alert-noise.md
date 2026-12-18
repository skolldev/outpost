---
title: Reduce alert noise
description: Limit a notification channel to the projects, environments and incidents your team handles.
sidebar:
  order: 14
---

Suppose the on-call channel receives every staging error, but the team only responds to production
outages. An admin can narrow that channel while keeping staging events available in **Issues**.

## Find the source

Open **Settings → Notification channels** and choose **History** beside the channel.
Match the time and trigger to a message you received. If two channels send to the same destination,
check both before editing either one.

**New issue** fires on the first event in an issue. If every message looks like the same error,
compare the issue links. Different issues for similar failures can point to
[how the SDK groups errors](/docs/learn/issues/#fingerprints).

## Keep production outages on call

1. Choose **Edit** beside the on-call channel.
2. Under **Triggers**, keep **Incident started** and **Incident resolved**. Clear **New issue**.
3. Under **Projects**, select the projects the team operates. Leaving every project unchecked
   includes all projects.
4. Under **Environments**, enter the exact environment name used by the monitors, such as
   `production`. An empty field includes all environments.
5. Choose **Save channel**.

If developers still need new errors, [create a separate channel](/docs/guides/using/set-up-notifications/#create-the-channel)
for **New issue** and send it to their destination.

## Verify the change

**Test** checks delivery and bypasses the filters. After the next real incident, compare the
monitor's environment and incident time with the channel's **History**. A suppressed delivery hit
the [channel limit](/docs/reference/webhook-payloads/#delivery).

If only the unresolved list is noisy, open the known issue and choose **Mute**. Outpost keeps the
events. Choose **Unmute** to return it to the list. [Muting](/docs/learn/issue-lifecycle/#muting-and-dropping-events) leaves
the channel settings unchanged.

## Next

- [Check delivery history](/docs/guides/using/set-up-notifications/#check-deliveries)
- [Check how errors are grouped](/docs/learn/issues/#fingerprints)

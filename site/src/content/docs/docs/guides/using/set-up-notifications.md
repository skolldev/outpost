---
title: Set up notifications
description: Get a message in Microsoft Teams or at your own webhook when a new issue appears or an uptime monitor goes down.
sidebar:
  order: 2
---

Sign in as an admin. You’ll need a URL that accepts the messages:

- For **Teams**, create a Workflows webhook for the Teams channel and copy its URL.
- For **Generic JSON**, run a receiver of your own. [Webhook payloads](/docs/reference/webhook-payloads/#generic-json)
  describes what it receives.

There is no type for Slack, and Slack does not accept Generic JSON as it is. To post there, run a receiver
that translates it.

Outpost has to reach the URL. Treat it as a secret: anyone who knows it can post to it.

## Create the channel

1. Open **Settings → Notification channels** and choose **New channel**.
2. Enter a **Name**, choose the **Type** and paste the **Webhook URL**.
3. Under **Triggers**, check what to send:
   - **New issue**
   - **Incident started** and **Incident resolved**, for [Uptime Monitors](/docs/guides/using/monitor-uptime/)
4. Under **Projects**, check the projects to cover, or none for all of them.
5. Under **Environments**, enter environment names separated by commas, such as `production`, or leave it
   empty for all of them.
6. Choose **Create channel**.

These triggers take the place of Sentry's alert rules. [Notification Channels](/docs/learn/issues/#notification-channels)
explains when each one fires.

## Test it

Choose **Test** next to the channel. It sends a test message whatever the triggers and filters, and
shows **Test delivered** or **Test failed**. Hover over **Test failed** to see why.

## Check deliveries

**History** next to a channel lists its recent notifications, and whether each was delivered, failed or
suppressed. A channel gets at most [10 Notifications a minute](/docs/reference/webhook-payloads/#delivery).

To pause a channel, choose **Disable**. **Edit** changes its triggers and filters.

## Next

- [Reduce alert noise](/docs/guides/using/reduce-alert-noise/)
- [Webhook payloads](/docs/reference/webhook-payloads/)
- [Monitor uptime](/docs/guides/using/monitor-uptime/)

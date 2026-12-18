---
title: Monitor uptime
description: Have Outpost check a URL on a schedule, and open an incident when it goes down.
sidebar:
  order: 3
---

Sign in as an admin. You’ll need a URL that answers while your service is healthy, such as a health
endpoint. [Uptime Monitors](/docs/learn/projects-environments-releases/#uptime-monitors) explains how
checks and incidents work.

Outpost's own server fetches the URL, so it has to be reachable from there. Internal addresses work.

## Create the monitor

1. Open **Settings → Uptime monitors** and choose **New monitor**.
2. Choose the **Project** and the **Environment** the URL belongs to. A project that has sent no
   telemetry yet has no environments to choose from, so type the name, such as `production`.
3. Enter the **URL**.
4. Choose the **Interval**, and the **Timeout** in seconds.
5. Choose **Test connection** to fetch the URL once. It shows the status and the time the response took
   to start, or why it failed.
6. Choose **Create monitor**.

[Limits](/docs/reference/limits/#uptime) lists the intervals and timeouts you can choose.

## Watch it

**Uptime** lists each uptime monitor with its history, and shows the ones that are down at the top. Open
one to see its failed uptime checks and its incidents.

To get alerts when a service goes down and recovers, [set up a Notification Channel](/docs/guides/using/set-up-notifications/)
with the **Incident started** and **Incident resolved** triggers.

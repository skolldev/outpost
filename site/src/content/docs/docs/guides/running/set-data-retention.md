---
title: Set data retention
description: Make Outpost delete telemetry after 30, 60, 90 or 180 days.
sidebar:
  order: 6
---

You need an Admin's account. By default Outpost keeps telemetry until you delete it.
[Data Retention Policy](/docs/learn/traces-and-logs/#data-retention-policy) explains what is deleted
and what stays.

1. Open **Settings → Data retention**.
2. Check **Automatically delete old data**.
3. Choose a **Retention period**.
4. Choose **Save data retention**.

Outpost deletes expired telemetry at its next [daily run](/docs/reference/limits/#history). Deleted
telemetry cannot be recovered, so [back up](/docs/guides/running/back-up-and-restore/) first if you
may need it.

To keep telemetry again, uncheck **Automatically delete old data** and save. Telemetry that was already
deleted stays deleted.

[Limits](/docs/reference/limits/#history) lists how long each kind of data is kept.

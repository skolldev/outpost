---
title: Set data retention
description: Make Outpost delete telemetry after 30, 60, 90 or 180 days.
sidebar:
  order: 6
---

Sign in as an admin. By default Outpost keeps telemetry until you delete it.
[Data Retention Policy](/docs/learn/sampling-and-retention/#retention) explains what is deleted
and what stays.

1. Open **Settings → Data retention**.
2. Check **Automatically delete old data**.
3. Choose a **Retention period**.
4. Choose **Save data retention**.

Outpost deletes expired telemetry during the next daily cleanup. Deleted
telemetry cannot be recovered, so [back up](/docs/guides/running/back-up-and-restore/) first if you
may need it.

:::since{version="next"}
**Settings → System health** shows when the last cleanup ran and what it removed, as
[Check system health](/docs/guides/running/check-system-health/) explains.
:::

To stop future cleanups of telemetry, uncheck **Automatically delete old data** and save.

[Limits](/docs/reference/limits/#history) lists how long each kind of data is kept.

## Next

- [Estimate storage requirements](/docs/guides/running/estimate-storage/)
- [Back up and restore](/docs/guides/running/back-up-and-restore/)
- [Check retention limits](/docs/reference/limits/#history)

---
title: Estimate storage requirements
description: Measure how fast your Outpost database grows and estimate space for a retention period.
sidebar:
  order: 7
---

Use a week of normal traffic to estimate how much space Outpost needs. Include busy days and a
typical release. A week of errors alone will tell you little about a deployment that also collects
logs and traces.

## Measure database growth

:::since{version="next"}
**Settings → System health** shows the database size and how much telemetry each recent week
stored. [Check system health](/docs/guides/running/check-system-health/) explains it.
:::

Run this read-only query on the Outpost database. Record the date and the result in bytes.

```sql
SELECT pg_database_size(current_database()) AS database_bytes;
```

With the [Docker Compose example](/docs/guides/running/deploy-docker-compose/), run it from the
directory containing `compose.yml`.

```bash
docker compose exec -T db psql -U outpost -d outpost -c 'SELECT pg_database_size(current_database()) AS database_bytes;'
```

Repeat at the same time a week later. Subtract the first reading from the second, then divide by
seven for average daily growth. Divide bytes by 1,073,741,824 to get GiB.

If [cleanup](/docs/reference/limits/#history) already removes old data, the difference includes
those deletions. A flat week can mean new data replaced expired data. Use the peak size observed
over several cleanup cycles for the current policy. To estimate a longer policy, measure a
representative period before data starts expiring on a test installation.

## Estimate a retention period

Suppose a new installation starts at 2 GiB and reaches 9 GiB after seven days without expiry.
That adds 1 GiB per day. At that rate, starting from the same 2 GiB baseline, the database would
reach about 32 GiB after 30 days or 92 GiB after 90 days.

Use this as a first estimate. [Retention](/docs/learn/sampling-and-retention/#retention)
applies to telemetry. Project settings and uploaded source maps can keep growing. Expired rows
can also leave space that PostgreSQL reuses later.

## Check the disk budget

1. Compare the estimate with the usable capacity of the database volume. Allow for traffic spikes,
   PostgreSQL write-ahead logs and temporary files. The query measures only the current database.
2. Budget separately for [backups](/docs/guides/running/back-up-and-restore/) and the
   [ingest spool](/docs/reference/configuration/#outpost_ingest_spool_directory) on the Outpost host.
3. Monitor free space and repeat the measurement after changing sampling, log levels or the number
   of projects. If the estimate exceeds capacity, expand storage or choose a shorter retention period
   before the disk fills.

## Next

- [Set data retention](/docs/guides/running/set-data-retention/)
- [Back up and restore](/docs/guides/running/back-up-and-restore/)

---
title: Back up and restore Outpost
description: Back up the PostgreSQL database that holds an Installation, and restore it.
sidebar:
  label: Back up and restore
  order: 4
---

The PostgreSQL database holds the whole Installation: telemetry, Projects, accounts, API Tokens,
settings and source maps. Back it up, and nothing else. The
[spool directory](/docs/reference/configuration/#outpost_ingest_spool_directory) only holds telemetry
in transit, and Outpost does not read it again after a restart.

The commands below run against the Compose file in
[Deploy with Docker Compose](/docs/guides/running/deploy-docker-compose/). For a managed database, use
its own backups, or run the same `pg_dump` and `pg_restore` against it.

## Back up

```bash
docker compose exec -T db pg_dump -U outpost --format=custom outpost > outpost.dump
```

Outpost keeps running meanwhile. The backup is consistent, and leaves out what arrives after it starts.

Copy `outpost.dump` off the server, and keep it as safe as the database: it holds every Project Key and
the telemetry your apps sent.

## Restore

A restore replaces the database, so telemetry received since the backup is lost.

1. Stop Outpost:

   ```bash
   docker compose stop outpost
   ```

2. Replace the database with an empty one:

   ```bash
   docker compose exec -T db dropdb -U outpost outpost
   docker compose exec -T db createdb -U outpost outpost
   ```

3. Load the backup:

   ```bash
   docker compose exec -T db pg_restore -U outpost --dbname=outpost --no-owner < outpost.dump
   ```

4. Start Outpost:

   ```bash
   docker compose start outpost
   ```

Run the [Outpost Version](/docs/learn/projects-environments-releases/#outpost-version) that made the
backup, or a newer one. A newer one upgrades the restored tables when it starts.

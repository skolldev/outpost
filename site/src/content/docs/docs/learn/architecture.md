---
title: Architecture and deployment
seoTitle: Outpost Architecture – One Container and PostgreSQL
description: How one Outpost process accepts telemetry, queues work and stores it in PostgreSQL.
sidebar:
  order: 1
---

An Outpost installation runs one application instance beside PostgreSQL. The same process serves
the UI, accepts telemetry, processes it in the background and runs uptime checks. PostgreSQL holds
the data that must survive a restart, including accounts, project settings and uploaded source maps.

## From request to database

Suppose an SDK sends an error and receives a `200` response. The event may take a moment to appear
because the request and the database write finish at different times.

1. Outpost checks the project key and request limits. It writes the incoming body to a temporary
   [spool directory](/docs/reference/configuration/#outpost_ingest_spool_directory).
2. A bounded queue in memory holds a reference to the file. Once the request is queued, Outpost
   acknowledges it. A full queue produces a `429` response instead.
3. Background workers read the queued data and write batches to PostgreSQL. The UI can show
   the event once the write commits.

One request can contain many records. A queue of ten requests might represent ten errors or
hundreds of log records. The [ingest metrics](/docs/reference/health-and-metrics/#ingest-metrics)
distinguish queue depth, processing time and dropped data.

## Restarts and upgrades

Outpost tries to finish queued work during shutdown. A crash or a short shutdown deadline can
lose accepted requests. The queue lives in the process, so a restart cannot replay leftover spool
files. [Database backups](/docs/guides/running/back-up-and-restore/) cover committed data.

Only one instance can run against the database at a time. An upgrade stops the old instance
before starting the new one. During the gap, delivery depends on the sender retrying.
The [Kubernetes deployment](/docs/guides/running/deploy-kubernetes/) uses one replica and
the `Recreate` strategy for this reason.

## Who shares an installation

Everyone who signs in can see every project. Separate installations give teams separate
access boundaries. Within one installation, projects let a team follow a request across services.

## Next

- [Projects and environments](/docs/learn/projects-environments-releases/)
- [Deploy with Docker Compose](/docs/guides/running/deploy-docker-compose/)
- [Estimate storage requirements](/docs/guides/running/estimate-storage/)

---
title: Upgrade Outpost
description: Move an Installation to a newer Outpost Version, and the steps particular versions need first.
sidebar:
  label: Upgrade
  order: 3
---

Any [Outpost Version](/docs/learn/projects-environments-releases/#outpost-version) upgrades directly to
any newer one, so you can skip versions. Only the latest version receives fixes.

Downgrades are not supported. A new version changes the database tables when it starts, and these
changes only go forward, so an older version cannot run on them again.

## Before you upgrade

1. Read the [version notes](#version-notes) for every version after the one you run. Do what they ask
   before you upgrade.
2. [Back up the database](/docs/guides/running/back-up-and-restore/). The backup is the only way back.

## Upgrade with Docker Compose

An image tag such as `0.5` follows that minor version's patch releases. To move to a newer minor
version, change the tag of the `outpost` image in `compose.yml` to it.

Then pull the image and restart Outpost:

```bash
docker compose pull outpost
docker compose up -d
```

## Upgrade on Kubernetes

Change the image tag in your manifest and apply it, or set the image directly:

```bash
kubectl set image deployment/outpost outpost=ghcr.io/skolldev/outpost:<minor-version>
kubectl rollout status deployment/outpost
```

To pick up a new patch release of the tag you already run, restart the Deployment. The manifest in
[Deploy on Kubernetes](/docs/guides/running/deploy-kubernetes/) pulls the image on every start.

```bash
kubectl rollout restart deployment/outpost
```

## While it upgrades

Outpost runs as [one instance](/docs/reference/limits/#installation), so it stops before the new version
starts, and does not receive telemetry in between. The new version changes the tables before it answers
on `/readyz`.

## After the upgrade

Check that [`/readyz`](/docs/reference/health-and-metrics/#health) answers `200`. **What's new**, in the
menu under your email address, lists what changed for Outpost Users.

To go back to the version you ran before, stop Outpost, [restore the backup](/docs/guides/running/back-up-and-restore/#restore),
and start the older image.

## Version notes

A version is listed here when an upgrade to it needs steps of your own, newest first. Versions that
are not listed need none.

### 0.5

After the upgrade, several [Tools](/docs/reference/agent-tools/) have new names. Update coding agents'
permissions and prompts that name the old ones.

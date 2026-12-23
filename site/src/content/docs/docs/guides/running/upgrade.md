---
title: Upgrade Outpost
description: Move an installation to a newer Outpost version, and the steps particular versions need first.
sidebar:
  label: Upgrade
  order: 3
---

You can upgrade directly to any newer version. Only the latest version receives fixes.

Outpost updates the database on startup. Older versions can’t use the upgraded tables, so
[rolling back](#roll-back-an-upgrade) requires a backup from before the upgrade.

## Before you upgrade

1. Read the [version notes](#version-notes) for every version after the one you run. Check which steps to take before and after the upgrade.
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

:::since{version="0.6"}
The upgrade to this version reads every stored event, transaction and log record once, to record when
each release was [first seen](/docs/learn/releases-and-symbolication/#first-seen) and which issues
each release had in each environment. On an installation with a lot of telemetry, expect a longer
start than usual.
:::

## After the upgrade

Check that [`/readyz`](/docs/reference/health-and-metrics/#health) returns `200 OK`. **What's new**, in the
menu under your email address, lists what changed for Outpost users.

## Roll back an upgrade

1. Stop Outpost. On Kubernetes, scale the deployment to zero and wait for the pod to stop.
2. [Restore the pre-upgrade backup](/docs/guides/running/back-up-and-restore/#restore).
   **Leave Outpost stopped.** You lose changes made since that backup.
3. Set the image to the exact version you ran before the upgrade. A minor tag can now point to a newer patch.
4. With Compose, run `docker compose up -d outpost` to recreate the container with that image.
   On Kubernetes, apply the previous manifest with one replica.
5. Check that `/readyz` returns `200 OK` before sending traffic again.

## Version notes

A version is listed here when an upgrade to it needs steps of your own, newest first. Versions that
are not listed need none.

:::since{version="0.6.1"}
### Restart policy

Outpost now exits when Java runs out of memory, instead of staying up without working. A container without a
restart policy then stays stopped. Before the upgrade, check that both services in your Compose file have this line:

```yaml
restart: unless-stopped
```

The Compose file in [Deploy with Docker Compose](/docs/guides/running/deploy-docker-compose/) already has it, and
Kubernetes restarts the container by default.

### Liveness probe on Kubernetes

Under heavy load, `/healthz` on port `8080` can answer too late, and Kubernetes then restarts a working Outpost. In your
manifest, add the port `{ name: management, containerPort: 9090 }` to the container and point its liveness probe there:

```yaml
livenessProbe: { httpGet: { path: /actuator/health/liveness, port: management } }
```
:::

### 0.5

After the upgrade, several [Tools](/docs/reference/agent-tools/) have new names. Update coding agents'
permissions and prompts that name the old ones.

## Next

- [Health and metrics](/docs/reference/health-and-metrics/)
- [Troubleshoot missing telemetry](/docs/guides/using/troubleshoot-missing-telemetry/)

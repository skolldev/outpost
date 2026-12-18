---
title: Releases and symbolication
description: How Outpost matches a browser stack frame to the source file that produced it and why upload timing affects grouping.
sidebar:
  order: 8
---

A browser error points to `main.js` at line 1, column 8421. A source map can translate that position
to a function and line in your original source. Outpost calls this translation **symbolication**.

## Releases

A release identifies one version of one project's code. Outpost creates the release when telemetry
first names it or when `sentry-cli` creates it. A source map upload can arrive before any customer
runs that version.

:::until{version="next"}
This is why **First seen** in [Releases](/docs/features/releases/) can precede the deployment.
:::

:::since{version="next"}
This is why **Created** in [Releases](/docs/features/releases/) can precede the deployment.

### First seen

For each environment, Outpost records when a release was first seen: the time of the earliest event,
transaction or log record it received from that release there. It is not a deployment time. It can
be a little later than the rollout, because a version reports nothing until it handles traffic. It
uses the time the telemetry carries, so a device with a wrong clock can move it earlier.

First seen stays the same after the telemetry behind it is
[deleted](/docs/learn/sampling-and-retention/#retention). A release known only from a source map upload has
none. If retention was on when you upgraded to this version, a release created before the retention
period began has none either, and never gets one: its earliest telemetry may already have been
deleted. Its page says that first seen is not known.
:::

## Artifact bundles

An artifact bundle contains build output uploaded together by `sentry-cli`. Each file is an artifact.
The minified JavaScript and the map must come from the same build. Two builds with the same release
name can still place a function at different positions in the generated file.

## Debug IDs

A Debug ID pairs a generated file with its source map. Outpost looks for a map matching the ID
reported for the frame. If that lookup fails and the event names a release, Outpost can also look
for the map by project, release and file name. For example, `main.js` can match `main.js.map`.

## When the map arrives

| Map available | What happens to the event |
| --- | --- |
| Before the error arrives | Outpost uses the original frames it can recover to compute the fingerprint. |
| After the error arrives | Outpost retries missing or partial mappings for the release. The stored event stays in its original issue. |

An earlier occurrence and a later one can therefore appear in different issues even if both now
show the same source line. Uploading the maps before the deployment keeps the frames used for
[grouping](/docs/learn/issues/#fingerprints) consistent.

## Next

- [Authentication and permissions](/docs/learn/access/)
- [Upload source maps](/docs/guides/using/upload-source-maps/)
- [Troubleshoot source maps](/docs/guides/using/troubleshoot-source-maps/)

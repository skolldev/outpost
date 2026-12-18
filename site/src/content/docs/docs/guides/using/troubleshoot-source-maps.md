---
title: Troubleshoot source maps
description: Match a minified browser frame to the deployed JavaScript and the source map uploaded for its release.
sidebar:
  order: 13
---

Start with one browser error that still points to a minified file after a deploy. Keep the
build output from that deploy so you can compare it with what the browser loaded.

## Identify the affected file

1. In **Issues**, open the issue and select an event from the affected deploy. Note its project,
   release and event ID. An issue can contain events from several releases.
2. In **Stacktrace**, find a minified frame from your app. Check the warning above the stack for
   **Missing debug IDs**. Note the entry for that file and its URL.
3. Open **Releases** and select the same project.

   :::until{version="next"}
   Expand the matching **Version**.
   :::

   :::since{version="next"}
   Select the matching **Version** to open its page.
   :::

   Compare **File**, **Type** and **Debug ID** with the warning.

## Match the symptom to the fix

- **No artifacts for this version.** Compare `SENTRY_PROJECT` with the project slug and the upload's
  release with the SDK's release. An [unknown slug](/docs/reference/sentry-compatibility/#sentry-cli-uploads)
  can be skipped without an error. If the upload failed, check the token's
  [`artifacts:write` scope](/docs/reference/scopes/#artifactswrite) and the [upload limits](/docs/reference/limits/#source-maps).
- **The ID is missing from the release.** Look for a `source_map` with the same
  [Debug ID](/docs/learn/releases-and-symbolication/#debug-ids) as the deployed JavaScript. Check that CI uploaded
  the directory it deployed, including the map for this chunk. A rebuild can produce different files.
- **The warning lists a file name instead of an ID.** Check that CI injected IDs before deployment
  and that the browser loaded the injected bundle. If the event has a release, Outpost can also
  look up a map by project, release and file name. For `main.js`, check for `main.js.map`.
- **The original file and line appear but the source is missing.** Check that the map includes
  the original source text in `sourcesContent`. Outpost uses it to show the lines around the error.

## Check the repaired build

[Upload the matching maps](/docs/guides/using/upload-source-maps/#upload-in-ci) with the release
name. Outpost retries stored events with missing or partial mappings for that release. Reopen
the same event and expand the frame in **Stacktrace**. Its issue stays the same.

If you had to rebuild, deploy the files from the new upload and generate a fresh error.
[Compare the event's source file and line](/docs/guides/using/upload-source-maps/#check-it)
with the code that threw the error.

## Next

- [Investigate an error](/docs/guides/using/investigate-an-error/)
- [Investigate a regression](/docs/guides/using/investigate-a-regression/)

---
title: Move from Sentry
seoTitle: Migrate from Sentry to Outpost
description: Switch apps that report to Sentry over to Outpost by changing their DSN, and what to check first.
sidebar:
  hidden: true
---

Your apps keep their Sentry SDKs. Moving them to Outpost means changing the DSN each one sends to.
Outpost does not import anything from Sentry: issues, events and settings you have there stay there.

## Check what you use

Outpost accepts errors, traces, logs and attachments, but not every Sentry feature.
[Sentry compatibility](/docs/reference/sentry-compatibility/) lists what Outpost accepts and what it does
not have, such as session replay, profiling, cron monitoring and release health.

An SDK that still sends replays, profiles or sessions gets no error from Outpost, which ignores them. To
save the traffic, turn them off in the SDK.

## Create the Projects

Create one Outpost project for each Sentry project, under **Settings → Projects**. Give each the
[Project Slug](/docs/learn/projects-environments-releases/#project-slug) your scripts use for its Sentry
project, so that `sentry-cli` commands keep their project name.

## Switch the DSN

Copy each project's DSN from **Settings → Projects**, and put it where the app sets its Sentry DSN.
Nothing else in the SDK's setup changes. The [SDK quick starts](/docs/quick-starts/connect-your-app/)
show where to set the DSN.

Deploy the app, then open **Issues** to see its first errors arrive.

## Move source map uploads

Point `sentry-cli` at Outpost: set `SENTRY_URL` to Outpost's address, and `SENTRY_AUTH_TOKEN` to an
Outpost API token with the `artifacts:write` scope. [Upload source maps](/docs/guides/using/upload-source-maps/)
has the steps.

## Replace your alerts

Sentry's alert rules do not carry over. Outpost notifies on a new issue and on uptime monitor
incidents, nothing else. [Set up notifications](/docs/guides/using/set-up-notifications/) for the
projects that need them.

## Keep Sentry for the old data

Keep your Sentry account as long as you need the history it holds. Outpost starts with the first event
each app sends to it, so an error that was already a Sentry issue arrives in Outpost as a new issue.

## Next

- [Connect your app](/docs/quick-starts/connect-your-app/)
- [Troubleshoot source maps](/docs/guides/using/troubleshoot-source-maps/)
- [Reduce alert noise](/docs/guides/using/reduce-alert-noise/)

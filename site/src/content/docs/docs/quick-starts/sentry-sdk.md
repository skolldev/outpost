---
title: Send telemetry from a Sentry SDK
description: Create an Outpost project, copy its DSN and set it in your app's Sentry SDK.
sidebar:
  label: Sentry SDK setup
  order: 2
---

[Start Outpost](/docs/quick-starts/run-outpost/) and sign in as an admin to create a project.

## Create a Project

1. Open **Settings → Projects** and choose **New project**.
2. Enter a project slug, choose the Platform, and choose **Create project**.
3. Copy the [DSN](/docs/learn/access/#dsns) under **Project keys**. It looks like this:

   ```text
   https://<project-key>@outpost.example.com/<project-id>
   ```

Then set the DSN in your app's SDK, with the guide for your framework.

## Angular

[Send telemetry from Angular](/docs/quick-starts/angular/) sets up errors, logs and traces.

## Spring Boot

[Send telemetry from Spring Boot](/docs/quick-starts/spring-boot/) sets up errors, logs and traces.

## Other Sentry SDKs

[Choose your SDK](/docs/quick-starts/connect-your-app/) for more tested examples.
If your SDK isn’t listed, use the project DSN in its Sentry configuration.
[Sentry compatibility](/docs/reference/sentry-compatibility/) lists what Outpost accepts, and what it
ignores.

## Check it

1. Send a test error from your app.
2. Open **Issues** in Outpost, select your project and include the last few minutes in the time range.
3. Open the issue and check that the event time matches your test.

Nothing there? Compare the DSN in **Settings → Projects** with the one in your app, then
[troubleshoot missing telemetry](/docs/guides/using/troubleshoot-missing-telemetry/).

Log records appear under **Logs** and transactions under **Traces** and **Performance**.

## Next

- [Investigate an error](/docs/guides/using/investigate-an-error/)
- [Upload source maps](/docs/guides/using/upload-source-maps/)
- [Configure distributed tracing](/docs/guides/using/configure-distributed-tracing/)

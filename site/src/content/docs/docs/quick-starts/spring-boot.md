---
title: Send telemetry from Spring Boot
seoTitle: Spring Boot Error Tracking with the Sentry SDK
description: Send errors, logs and traces from a Spring Boot app to Outpost with the Sentry SDK.
sidebar:
  label: Spring Boot
---

In [Outpost](/docs/quick-starts/run-outpost/), [create a project](/docs/quick-starts/sentry-sdk/#create-a-project)
with **Spring Boot** as the **Platform**. Copy its DSN from **Project keys**.

This example was tested with Spring Boot 4.2, `sentry-spring-boot-4-starter` 8.69 and Outpost 0.5.

## Install the SDK

Add the starter, and `sentry-logback` to send log records:

```groovy title="build.gradle"
dependencies {
    implementation 'io.sentry:sentry-spring-boot-4-starter:8.69.0'
    implementation 'io.sentry:sentry-logback:8.69.0'
}
```

## Configure Spring Boot

Set the DSN in `application.yaml`:

```yaml title="src/main/resources/application.yaml"
sentry:
  dsn: https://<project-key>@outpost.example.com/<project-id>
  environment: production
  release: my-api@1.0.0
  traces-sample-rate: 1.0
  logs:
    enabled: true
```

An exception a controller throws now becomes an event, each request a transaction, and each SLF4J log
line at `INFO` or above a log record.

A log line at `ERROR` also becomes an event, so it opens or joins an issue, even when it carries no
exception. `sentry-logback` does this by default.

## Check it

Test locally with a test project. A first event can trigger a
[new issue notification](/docs/learn/notification-delivery/).

1. Add this line inside an existing controller method, restart the app and call that endpoint once.

   ```java
   io.sentry.Sentry.captureException(new RuntimeException("Hello from Outpost"));
   ```

2. In Outpost, open **Issues**, select your project and include the last few minutes in the time range.
3. Open the issue with `Hello from Outpost` in its title and check that the event time matches your
   test. In **Stacktrace**, find the call you added.
4. Remove the test line so later requests don't send more events.

Nothing there? Compare the DSN in **Settings → Projects** with the one in your app, then
[troubleshoot missing telemetry](/docs/guides/using/troubleshoot-missing-telemetry/).

Log records appear under **Logs** and transactions under **Traces** and **Performance**.

## Next

- [Configure distributed tracing](/docs/guides/using/configure-distributed-tracing/)
- [Search and filter logs](/docs/guides/using/search-and-filter-logs/)
- [Investigate an error](/docs/guides/using/investigate-an-error/)

---
title: Send telemetry from a Sentry SDK
description: Point an Angular or Spring Boot app's Sentry SDK at Outpost, and see its errors, logs and traces.
sidebar:
  label: Angular and Spring Boot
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

The examples below were run against Outpost 0.5 with `@sentry/angular` 11.28 on Angular 22, and with
`sentry-spring-boot-4-starter` 8.69 on Spring Boot 4.2.

## Angular

Install the SDK:

```bash
npm install @sentry/angular
```

Call `Sentry.init` before the app starts, in `src/main.ts`:

```ts title="src/main.ts"
import { bootstrapApplication } from '@angular/platform-browser';
import * as Sentry from '@sentry/angular';
import { appConfig } from './app/app.config';
import { App } from './app/app';

Sentry.init({
  dsn: 'https://<project-key>@outpost.example.com/<project-id>',
  environment: 'production',
  release: 'my-app@1.0.0',
  integrations: [Sentry.browserTracingIntegration()],
  tracesSampleRate: 1.0,
});

bootstrapApplication(App, appConfig).catch((err) => console.error(err));
```

Add Sentry's error handler and trace service to the providers, in `src/app/app.config.ts`:

```ts title="src/app/app.config.ts" ins={3-5,9,16-19}
import {
  ApplicationConfig,
  ErrorHandler,
  inject,
  provideAppInitializer,
  provideBrowserGlobalErrorListeners,
} from '@angular/core';
import { provideRouter } from '@angular/router';
import * as Sentry from '@sentry/angular';
import { routes } from './app.routes';

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideRouter(routes),
    { provide: ErrorHandler, useValue: Sentry.createErrorHandler() },
    provideAppInitializer(() => {
      inject(Sentry.TraceService);
    }),
  ],
};
```

An uncaught error now becomes an event, each page load a transaction, and `Sentry.logger.info('…')` a
log record.

## Spring Boot

Add the starter, and `sentry-logback` to send log records:

```groovy title="build.gradle"
dependencies {
    implementation 'io.sentry:sentry-spring-boot-4-starter:8.69.0'
    implementation 'io.sentry:sentry-logback:8.69.0'
}
```

Configure it in `application.yaml`:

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

Run one of these checks locally with a test project. A first event can trigger a
[new issue notification](/docs/learn/issues/#notification-channels).

**Angular** — Add this line immediately after `Sentry.init(...)` in `src/main.ts`, then load the app once.

```ts
Sentry.captureException(new Error('Hello from Outpost'));
```

**Spring Boot** — Add this line inside an existing controller method, restart the app and call that
endpoint once.

```java
io.sentry.Sentry.captureException(new RuntimeException("Hello from Outpost"));
```

Remove the test line so later page loads or requests don't send more events.

1. Open **Issues** in Outpost, select your test project and include the last few minutes in the time range.
2. Open the issue with `Hello from Outpost` in its title. Check that the event time matches your test.
   If you ran the check twice, both events may be in the same issue.
3. In **Stacktrace**, find the call you added. For minified browser code,
   [upload source maps](/docs/guides/using/upload-source-maps/).

Nothing there? Compare the DSN in **Settings → Projects** with the one in your app, then
[troubleshoot missing telemetry](/docs/guides/using/troubleshoot-missing-telemetry/).

Log records appear under **Logs** and transactions under **Traces** and **Performance**.

## Other Sentry SDKs

[Choose your SDK](/docs/quick-starts/connect-your-app/) for more tested examples.
If your SDK isn’t listed, use the project DSN in its Sentry configuration.
[Sentry compatibility](/docs/reference/sentry-compatibility/) lists what Outpost accepts, and what it
ignores.

## Next

- [Issues](/docs/learn/issues/) explains how events are grouped, and how source maps work
- [Upload source maps](/docs/guides/using/upload-source-maps/) for readable browser stacks
- [Traces and logs](/docs/learn/traces-and-logs/)

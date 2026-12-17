---
title: Send telemetry from a Sentry SDK
description: Point an Angular or Spring Boot app's Sentry SDK at Outpost, and see its errors, logs and traces.
sidebar:
  label: Sentry SDK
  order: 2
---

You need a running Outpost, and an Admin's account to create a Project. [Run Outpost](/docs/quick-starts/run-outpost/)
starts one.

## Create a Project

1. Open **Settings → Projects** and choose **New project**.
2. Enter a Project Slug, choose the Platform, and choose **Create project**.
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

An uncaught error now becomes an Event, each page load a Transaction, and `Sentry.logger.info('…')` a
Log Record.

## Spring Boot

Add the starter, and `sentry-logback` to send Log Records:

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

An exception a controller throws now becomes an Event, each request a Transaction, and each SLF4J log
line at `INFO` or above a Log Record.

A log line at `ERROR` also becomes an Event, so it opens or joins an Issue, even when it carries no
exception. `sentry-logback` does this by default.

## Check it

Make your app throw an error, then open **Issues** in Outpost. Log Records are under **Logs**, and
Transactions under **Traces** and **Performance**.

Nothing there? Open **Settings → Projects** and compare the DSN with the one in your app.

## Other Sentry SDKs

Other Sentry SDKs take the same DSN in the same place. They have not been checked against Outpost.
[Sentry compatibility](/docs/reference/sentry-compatibility/) lists what Outpost accepts, and what it
ignores.

## Next

- [Issues](/docs/learn/issues/) explains how Events are grouped, and
  [Symbolication](/docs/learn/issues/#symbolication) how to get readable browser stacks
- [Traces and logs](/docs/learn/traces-and-logs/)

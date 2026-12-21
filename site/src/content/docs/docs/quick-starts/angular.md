---
title: Send telemetry from Angular
seoTitle: Angular Error Tracking with the Sentry SDK
description: Send errors, logs and traces from an Angular app to Outpost with the Sentry SDK.
sidebar:
  label: Angular
---

In [Outpost](/docs/quick-starts/run-outpost/), [create a project](/docs/quick-starts/sentry-sdk/#create-a-project)
with **Angular** as the **Platform**. Copy its DSN from **Project keys**.

This example was tested with Angular 22, `@sentry/angular` 11.28 and Outpost 0.5.

## Install the SDK

From your app directory, run:

```bash
npm install @sentry/angular
```

## Configure Angular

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

## Check it

Test locally with a test project. A first event can trigger a
[new issue notification](/docs/learn/notification-delivery/).

1. Add this line immediately after `Sentry.init(...)` in `src/main.ts`, then load the app once.

   ```ts
   Sentry.captureException(new Error('Hello from Outpost'));
   ```

2. In Outpost, open **Issues**, select your project and include the last few minutes in the time range.
3. Open the issue with `Hello from Outpost` in its title and check that the event time matches your
   test. In **Stacktrace**, find the call you added. For minified code,
   [upload source maps](/docs/guides/using/upload-source-maps/).
4. Remove the test line so later page loads don't send more events.

Nothing there? Compare the DSN in **Settings → Projects** with the one in your app, then
[troubleshoot missing telemetry](/docs/guides/using/troubleshoot-missing-telemetry/).

Log records appear under **Logs** and transactions under **Traces** and **Performance**.

## Next

- [Upload source maps](/docs/guides/using/upload-source-maps/)
- [Configure distributed tracing](/docs/guides/using/configure-distributed-tracing/)
- [Investigate an error](/docs/guides/using/investigate-an-error/)

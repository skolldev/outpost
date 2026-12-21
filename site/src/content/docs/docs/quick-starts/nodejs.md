---
title: Send an error from Node.js
seoTitle: Node.js Error Tracking with the Sentry SDK
description: Use the Sentry SDK for Node.js to send a test error to Outpost and find it in Issues.
sidebar:
  label: Node.js
  order: 7
---

[Create a project](/docs/quick-starts/sentry-sdk/#create-a-project) with **Other** as the platform.
Copy the DSN under **Project keys**.

This example was tested with Node.js 24.18.0, `@sentry/node` 11.28.0 and Outpost 0.5.

## Install the SDK

Run this command in your Node.js project directory.

```bash
npm install @sentry/node
```

## Send a test error

Save this script as `check-outpost.mjs`. The last line gives the SDK up to five seconds to send the
event before the script exits.

```js title="check-outpost.mjs"
import * as Sentry from '@sentry/node';

Sentry.init({
  dsn: process.env.SENTRY_DSN,
  environment: 'development',
});

Sentry.captureException(new Error('Hello from Node.js'));
await Sentry.close(5000);
```

Replace the example DSN with the one you copied and run the script once.

```bash
SENTRY_DSN='https://<project-key>@outpost.example.com/<project-id>' node check-outpost.mjs
```

## Check it

Open **Issues**, select your project and choose the `development` environment.
Open **Error: Hello from Node.js** and look for `check-outpost.mjs` in **Stacktrace**.

If the issue is missing, compare the DSN in your command with the one in **Settings → Projects**,
then [troubleshoot missing telemetry](/docs/guides/using/troubleshoot-missing-telemetry/).

In your app, set `SENTRY_DSN` in the environment and call `Sentry.init` at startup. Keep
`Sentry.close` in the test script. It shuts down the SDK.

## Next

- [Investigate an error](/docs/guides/using/investigate-an-error/)
- [Configure distributed tracing](/docs/guides/using/configure-distributed-tracing/)
- [Set up notifications](/docs/guides/using/set-up-notifications/)

---
title: Send a browser error from Next.js
seoTitle: Next.js Browser Error Tracking
description: Use the Sentry SDK with the Next.js App Router to send a browser error to Outpost and find it in Issues.
sidebar:
  label: Next.js
  order: 4
---

This example covers browser errors in a Next.js App Router app. It was tested with Next.js 16.5.3,
React 19.3.1, `@sentry/nextjs` 11.28.0 and Outpost 0.5.

[Create a project](/docs/quick-starts/sentry-sdk/#create-a-project) in Outpost. Choose **Other** for
**Platform** and copy the DSN from **Project keys**.

## Install the SDK

From your app directory, run:

```bash
npm install @sentry/nextjs
```

## Configure the browser SDK

In the terminal you use to start Next.js, set `NEXT_PUBLIC_SENTRY_DSN`. Replace the example DSN
with the one you copied.

```bash
export NEXT_PUBLIC_SENTRY_DSN='https://<project-key>@outpost.example.com/<project-id>'
```

Initialize the SDK in `instrumentation-client.js` alongside the `app` directory. If your app uses
`src/app`, put the file in `src`.

```js title="instrumentation-client.js"
import * as Sentry from '@sentry/nextjs';

Sentry.init({
  dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
  environment: 'development',
});
```

## Check it

Add a temporary `outpost-test/page.jsx` inside your `app` directory.

```jsx title="app/outpost-test/page.jsx"
'use client';

import * as Sentry from '@sentry/nextjs';

export default function OutpostTest() {
  return (
    <button onClick={() => Sentry.captureException(new Error('Hello from Next.js'))}>
      Send test error
    </button>
  );
}
```

1. Start or restart the development server with `npm run dev`.
2. Open `/outpost-test` in your app and choose **Send test error** once.
3. In Outpost, open **Issues**, select your project and filter by `development`.
4. Open `Error: Hello from Next.js` and check the event time. Remove the temporary page.

If the issue is missing, compare the DSN with **Settings → Projects** and restart the development
server after changing `NEXT_PUBLIC_SENTRY_DSN`. Then [troubleshoot missing telemetry](/docs/guides/using/troubleshoot-missing-telemetry/).

## Next

- [Upload source maps](/docs/guides/using/upload-source-maps/)
- [Investigate an error](/docs/guides/using/investigate-an-error/)
- [Set up notifications](/docs/guides/using/set-up-notifications/)

---
title: Send errors from React
seoTitle: React Error Tracking with the Sentry SDK
description: Connect a React 19 browser app to Outpost with the Sentry SDK and check your first error.
sidebar:
  label: React
  order: 3
---

In [Outpost](/docs/quick-starts/run-outpost/), [create a project](/docs/quick-starts/sentry-sdk/#create-a-project)
with **Other** as the **Platform**. Copy its DSN from **Project keys**.

This example was tested with React 19.3.1 and `@sentry/react` 11.28.0.

## Install the SDK

From your app directory, run:

```bash
npm install @sentry/react
```

## Configure React

In your browser entry point, replace the example DSN with the one you copied. Initialize the SDK
before rendering your app and add the error handlers to your existing `createRoot` call.

```jsx title="src/main.jsx"
import { createRoot } from 'react-dom/client';
import * as Sentry from '@sentry/react';
import App from './App.jsx';

Sentry.init({
  dsn: 'https://<project-key>@outpost.example.com/<project-id>',
  environment: 'development',
});

createRoot(document.getElementById('root'), {
  onUncaughtError: Sentry.reactErrorHandler(),
  onCaughtError: Sentry.reactErrorHandler(),
  onRecoverableError: Sentry.reactErrorHandler(),
}).render(<App />);
```

## Check it

In a local build, add a temporary button to your app. Here is a minimal `src/App.jsx` for the test.

```jsx title="src/App.jsx"
import * as Sentry from '@sentry/react';

export default function App() {
  return (
    <button onClick={() => Sentry.captureException(new Error('Hello from React'))}>
      Send test error
    </button>
  );
}
```

1. Open the app and choose **Send test error** once.
2. In Outpost, open **Issues**, select your project and choose the `development` environment.
3. Open `Error: Hello from React` and check the event time. Remove the test button and its import.

If the event is missing, check the DSN in **Settings → Projects** and
[troubleshoot missing telemetry](/docs/guides/using/troubleshoot-missing-telemetry/).

## Next

- [Upload source maps](/docs/guides/using/upload-source-maps/)
- [Investigate an error](/docs/guides/using/investigate-an-error/)
- [Set up notifications](/docs/guides/using/set-up-notifications/)

---
title: Send errors from Vue
seoTitle: Vue Error Tracking with the Sentry SDK
description: Connect a Vue 3 app to Outpost with the Sentry SDK and find your first error in Issues.
sidebar:
  label: Vue
  order: 5
---

[Start Outpost](/docs/quick-starts/run-outpost/) and [create a test project](/docs/quick-starts/sentry-sdk/#create-a-project).
Choose **Other** for **Platform** and copy the DSN under **Project keys**.

This example was tested with Vue 3.5.48, `@sentry/vue` 11.28.0 and Outpost 0.5.

## Install the SDK

Run this command in your Vue app directory.

```bash
npm install @sentry/vue
```

## Configure Vue

In `src/main.js`, pass your Vue app to `Sentry.init` before calling `app.mount`. Replace the
example DSN with the one you copied.

```js title="src/main.js"
import { createApp } from 'vue';
import * as Sentry from '@sentry/vue';
import App from './App.vue';

const app = createApp(App);

Sentry.init({
  app,
  dsn: 'https://<project-key>@outpost.example.com/<project-id>',
  environment: 'development',
});

app.mount('#app');
```

## Check it

Add a temporary button to a local component. This example uses `src/App.vue`.

```vue title="src/App.vue"
<script setup>
import * as Sentry from '@sentry/vue';

function sendTestError() {
  Sentry.captureException(new Error('Hello from Vue'));
}
</script>

<template>
  <button type="button" @click="sendTestError">Send test error</button>
</template>
```

1. Open your app and choose **Send test error** once.
2. Open **Issues** in Outpost, select your test project and filter by `development`.
3. Open `Error: Hello from Vue` and check the event time. Remove the test button, its handler
   and the SDK import from `App.vue`.

If the issue is missing, compare the DSN in `src/main.js` with the one in **Settings → Projects**,
then [troubleshoot missing telemetry](/docs/guides/using/troubleshoot-missing-telemetry/).

## Next

- [Upload source maps](/docs/guides/using/upload-source-maps/)
- [Investigate an error](/docs/guides/using/investigate-an-error/)
- [Set up notifications](/docs/guides/using/set-up-notifications/)

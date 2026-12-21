---
title: Send an error from Python
seoTitle: Python Error Tracking with sentry-sdk
description: Send a Python exception to Outpost with sentry-sdk and find the event in Issues.
sidebar:
  label: Python
  order: 8
---

[Start Outpost](/docs/quick-starts/run-outpost/) and
[create a test project](/docs/quick-starts/sentry-sdk/#create-a-project). Choose **Other** for
**Platform** and copy the [DSN](/docs/learn/access/#dsns) under **Project keys**.

This example was tested with Python 3.14.6, `sentry-sdk` 3.1.0 and Outpost 0.5.

## Install the SDK

In an empty directory, create a virtual environment and install the SDK:

```bash
python3 -m venv .venv
.venv/bin/python -m pip install sentry-sdk==3.1.0
```

## Send a test error

Save this script as `check_outpost.py`:

```python title="check_outpost.py"
import os

import sentry_sdk

sentry_sdk.init(dsn=os.environ["SENTRY_DSN"], environment="development")

try:
    raise RuntimeError("Hello from Python")
except RuntimeError as error:
    sentry_sdk.capture_exception(error)
    sentry_sdk.flush(timeout=5)
```

Replace the example DSN with the one you copied and run the script:

```bash
export SENTRY_DSN='https://<project-key>@outpost.example.com/<project-id>'
.venv/bin/python check_outpost.py
```

## Check it

Open **Issues** in Outpost, select your test project and filter by `development`.
Open `RuntimeError: Hello from Python` and look for `check_outpost.py` in **Stacktrace**.

If the issue is missing, [check the DSN and filters](/docs/guides/using/troubleshoot-missing-telemetry/).

In your app, set `SENTRY_DSN` and call `sentry_sdk.init` at startup. Set `environment` to match
the deployment. Leave the test exception in the script.

## Next

- [Investigate an error](/docs/guides/using/investigate-an-error/)
- [Set up notifications](/docs/guides/using/set-up-notifications/)

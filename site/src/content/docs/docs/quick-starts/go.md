---
title: Send a message from Go
description: Use sentry-go to send a test message to Outpost and find it in Issues.
sidebar:
  label: Go
  order: 6
---

[Start Outpost](/docs/quick-starts/run-outpost/) and
[create a test project](/docs/quick-starts/sentry-sdk/#create-a-project). Choose **Other** for
**Platform** and copy the [DSN](/docs/learn/access/#dsns) under **Project keys**.

This example was tested with Go 1.26.0, `sentry-go` v0.50.1 and Outpost 0.5.

:::until{version="next"}
Use `CaptureMessage` for this check because [Go exceptions can produce unlabeled issues](/docs/reference/sentry-compatibility/#sentry-envelopes).
:::

## Install the SDK

In an empty directory, create a Go module and install the SDK.

```bash
go mod init example.com/outpost-check
go get github.com/getsentry/sentry-go@v0.50.1
```

## Send a test message

Save this program as `check_message.go`. It waits up to five seconds for the SDK to send the event
before exiting.

```go title="check_message.go"
package main

import (
	"log"
	"os"
	"time"

	"github.com/getsentry/sentry-go"
)

func main() {
	dsn := os.Getenv("SENTRY_DSN")
	if dsn == "" {
		log.Fatal("Set SENTRY_DSN to your Outpost project DSN")
	}
	if err := sentry.Init(sentry.ClientOptions{
		Dsn:         dsn,
		Environment: "development",
	}); err != nil {
		log.Fatal(err)
	}

	sentry.CaptureMessage("Hello from Go")
	if !sentry.Flush(5 * time.Second) {
		log.Fatal("Timed out sending the test event")
	}
}
```

Replace the example DSN with the one you copied and run the program.

```bash
SENTRY_DSN='https://<project-key>@outpost.example.com/<project-id>' go run check_message.go
```

## Check it

Open **Issues** in Outpost, select your test project and filter by `development`.
Open `Hello from Go` and check that the event time matches your test. The event level is `info`.

If the issue is missing, [check the DSN and filters](/docs/guides/using/troubleshoot-missing-telemetry/).

In your app, call `sentry.Init` at startup and `sentry.Flush` before shutdown.
Set `Environment` to match the deployment.

## Next

- [Set up notifications](/docs/guides/using/set-up-notifications/)
- [Sentry compatibility](/docs/reference/sentry-compatibility/)

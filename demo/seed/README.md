# Realistic demo data

Fills a local Outpost with a month of telemetry from a fictional company, for showing
the product to people. Unlike the shop in `demo/` (a real app you click by hand), this
needs nothing running but Outpost.

```bash
docker compose up -d --build         # no --profile demo: its apps would send their own traffic
python3 demo/seed/seed.py            # wipe and backfill, under a minute
python3 demo/seed/seed.py --live     # same, then keep traffic flowing until Ctrl-C
python3 demo/seed/seed.py --live-only  # just the traffic, on top of an existing seed
```

Sign in at <http://localhost:8080> with your usual admin account.

**It is destructive.** Every Project and all telemetry, uptime and notification data in
the local database is removed. Outpost Users, API Tokens and settings stay. Re-run it any
time: everything is relative to the current time, so a fresh seed always ends "now".

Run `--live` right before presenting and leave it running: without it, "last seen" ages,
the log tail stands still, and the incident that is happening "right now" drifts into
the past. A seed from the day before will not look current.

## How it works

The telemetry is real as far as Outpost can tell. Python generates Sentry envelopes and
posts them to the public ingest endpoint, and source maps go through the same API
`sentry-cli` uses, so fingerprinting, rollups, trace correlation and symbolication are
all Outpost's own work. Ingest accepts timestamps up to 30 days old, which sets the
window (`pipeline/Timestamps.java`).

SQL only does what has no ingest path: the wipe and project setup, 90 days of uptime
history, notification history, Release dates (ingest stamps them with the time of
receipt), Issue status and three Member accounts, which share the admin's password.

Uptime Monitors point at fictional hosts, so they are parked with a `next_check_at` far
in the future. `--live` writes their checks instead.

| File | What's in it |
| --- | --- |
| `world.py` | The company: Projects, release train, incident timeline, traffic curve, customers |
| `issues.py` | The Issue catalogue: exception chains, frames, when each one happens |
| `traffic.py` | Turns a request into correlated transactions, spans, logs and Events |
| `sources.py` | The TypeScript and Python that stack traces point into |
| `sourcemaps.py` | Builds and uploads real artifact bundles |
| `transport.py` | Envelope framing and the HTTP sender |
| `seed.py` | The CLI, and everything that goes through SQL |

## The story in the data

Larkspur sells plants and garden supplies online across Europe. Traffic peaks in the
evening and on Sundays, and four Projects serve it: `storefront-web` (Angular),
`commerce-api` and `payments-service` (Spring Boot) and `fulfillment-worker` (Celery).

The UI defaults to the last 14 days, so pick **Last 30 days** for the older rows. Issues
below 100% trace sampling show no **View trace** button on some Events, as with a real
SDK; the Issues in this table always have one.

| When | What happened | Where to look |
| --- | --- | --- |
| **Right now** | A shipping carrier is degraded, starting about 5½ hours ago | Uptime shows `carriers.larkspur.example` down. Issues (last 24 hours): `ReadTimeout` and `HTTPError` 429 in the worker. Logs: queue depth warnings |
| 2–3 working days ago | `commerce-api@2.41.0` shipped a coupon bug, hotfixed by `2.41.1` | `NullPointerException` on Coupon, resolved. Filter Issues by that Release |
| 6 days ago, evening | The payment provider went down for 47 minutes | One failed checkout spans all three services: open `ApiConnectionException`, then **View trace**. Logs timeline shows the spike |
| 8–10 days ago | Autumn sale tripled traffic | Traces and Logs volume. Pool exhaustion 9 days ago: the fatal `CannotCreateTransactionException`, with a 30 s connection wait in its trace |
| 10 working days ago | `commerce-api@2.40.0` slowed search | Performance: `GET /api/v2/search` p95 steps up and stays up. It is still unfixed, and `QueryTimeoutException` starts the same day |
| 22 days ago | Redis failover, 23 minutes | Redis timeouts in `commerce-api`, broker errors in the worker |

Smaller things worth clicking:

- **Symbolication:** any storefront Issue, such as `TypeError … reading 'variants'`, shows
  TypeScript with source context, recovered by Outpost from a minified bundle.
- **Missing source maps:** `ReferenceError: structuredClone` comes from
  `storefront-web@4.19.0-rc.1` in staging, whose maps were never uploaded, so it shows the
  warning banner and minified frames.
- **N+1 queries:** any `GET /api/v2/orders` trace has one query per order.
- **Browser-specific bug:** `RangeError: Invalid time value` is Safari only.
- **Deploy fallout:** `Failed to fetch dynamically imported module` spikes after each
  storefront release, when old tabs ask for chunks that no longer exist.
- **Python context:** worker Issues carry source lines, as sentry-python sends them.

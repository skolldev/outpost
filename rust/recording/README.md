# Recording the Java server

567 requests, with the Java server's answers and the database rows each one changed, in [`../app-cases/`](../app-cases/). A build of the port has to match all of them.

```sh
rust/recording/setup.sh              # build the jar, start PostgreSQL on port 5450, seed it (about 10 seconds)
rust/recording/replay.sh             # replay against rust/app, in three shards (about 50 seconds)
rust/recording/replay.sh --whole     # the same in one run, as `app lift` does
rust/recording/replay.sh original    # replay against Java
rust/recording/record.sh             # record again (about 90 seconds)
docker stop outpost-recording-db     # when done
```

It needs Docker, a JDK 25 and `rust-anything`. Its files are in `/tmp/outpost-recording`, and it uses ports 5450, 18200 to 18204 and free ones.

| File | What it does |
| --- | --- |
| `cases.py` | The requests. A name may be used once. Everything before `FIRST_WRITE` must not depend on another request |
| `seed.sql` | The data every run starts from |
| `cursors.json` | Second-page cursors. Run `cursors.sh` after changing the seed |
| `dump.sql` | What is compared in the database after each request |
| `routes.py` | Lists the Java routes that no request reaches |

## Why it is built like this

- **Telemetry is dated January 2026, and requests name their window.** The answers never age, so their timestamps are compared exactly. `record.sh` masks only dates after January 2026.
- **Uptime data is dated 10 days before the run**, because Outpost shows only the last 90 days of it. Its timestamps are masked.
- **Events sent during the run are older than 30 days**, so Outpost stores the time of receipt, today and next year.
- **Sessions are signed with a fixed secret.** The recorder cannot pass a cookie from one answer to the next request.

## What it does not cover

The Java tests, aimed at the Rust server, have to cover these (ADR-006):

- the two live log streams (`live=true`), which never end
- MCP beyond refused tokens, because a client must send back a session id
- anything relative to now: sparklines, default windows, recent Events, uptime days
- outgoing requests: uptime probes and notifications
- the expiry and signature of a new session cookie, which are masked
- load, timeouts, shutdown, and a database that goes away

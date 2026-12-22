# Outbound and operational parts in Rust

Covers `uptime/`, `notifications/`, `health/`, `selfmonitoring/`, `logging/` and `retention/`. Researched 2026-12-22.

**How to read the evidence**

- Java paths are relative to `server/src/main/java/dev/outpost/`.
- `[JDK]` is JDK 25.0.2 source (`lib/src.zip`), package `jdk.internal.net.http` unless named.
- `[run]` means observed in a throwaway program against local test servers: JDK 25.0.2 on macOS against `reqwest` 0.13.5 on macOS. Refused, DNS, timeout and untrusted-certificate results were repeated on Linux with JDK 25.0.5.1, the one inside the `outpost:0.6.0` image. No Rust program was run on Linux.
- `[crate]` is the published source of the version named, readable at `https://docs.rs/crate/<name>/<version>/source/`.
- Outpost itself was not started. The metric names come from registering the same meters with the same Micrometer 1.18.0 jars.

## 1. Recommendations

| Job | Use | Why |
| --- | --- | --- |
| Outbound HTTP | `reqwest` 0.13.5, with automatic redirects off and **our own redirect loop** | Its defaults differ from Java in ways that change up/down (traps 1 to 4). With the loop, a prototype matched Java on status, final path and Failure Kind for the 38 test URLs that both could be compared on, except a 500 KB header `[run]` |
| TLS | OpenSSL (`native-tls-vendored`) or `rustls`: **owner decision A** | `rustls` marks some servers down that Java accepts (trap 5) |
| URL checks | A port of the `java.net.URI` rules, then `url` 2.5 to connect | `url` accepts and rewrites what Java rejects or keeps (trap 6) |
| Timestamps in payloads | `chrono` 0.4 with `to_rfc3339_opts(SecondsFormat::AutoSi, true)` | Same 0/3/6/9 digits as `Instant.toString()`. `jiff` prints `.1Z` where Java prints `.100Z` `[run]` |
| Payload JSON | `serde_json` with structs or `preserve_order` | Same bytes as Jackson except hex case (trap 14) |
| Schedulers | `tokio` 1.55 tasks plus `CancellationToken` and `TaskTracker` from `tokio-util` 0.7 | Direct replacement for `SmartLifecycle`; section 4 has the order |
| Metrics | Our own `IngestMetrics` struct of atomics, exported through the `prometheus` 0.14.0 crate with a custom `Collector` | The health page reads the counters back, and we need summaries plus `_max` (section 5) |
| Percentiles | `hdrhistogram` 7.6 at 1 significant digit, three 20 s rings | What Micrometer does. p95 of 1..100 ms: 96.468991 ms in Rust, 96.436224 ms in Java `[run]` |
| Process metrics | `metrics-process` 2.4.3, or read `/proc/self` | Standard `process_*` names (it is built for the `metrics` facade, so its collector values need copying) |
| Self-monitoring | `sentry` 0.49.6 with separate `sentry-tracing` layers, and **our own request middleware instead of `SentryHttpLayer`** | `SentryHttpLayer` keeps headers and query strings, and transactions have no `before_send` (section 7) |
| Logging | `tracing` 0.1 and `tracing-subscriber` 0.3 with a custom `FormatEvent` | Needed to keep today's line layout, if wanted (decision F) |

### The three metrics crates

| | `metrics` 0.25 + exporter 0.19 | `prometheus` 0.14.0 | `prometheus-client` 0.26 |
| --- | --- | --- | --- |
| Exact names and labels | yes `[run]` | yes `[run]` | yes, adds `_total` itself `[run]` |
| `summary` with `quantile` | yes, but not Micrometer's window: see below | no recorder, but a `Collector` can return one and the text encoder prints it `[run]` | no summary type in `src/metrics/` `[crate]` |
| `_max` gauge | write it yourself | write it yourself | write it yourself |
| Read a value back in-process | no, the facade only writes | yes (`IntCounter::get`) | yes (`Counter::get`) |
| Last release | 2026-11-30 | 2025-03-27 | 2026-11-11 |

The `metrics` exporter also **lost samples from its quantiles** in a test: 100 values of 1 to 100 ms recorded before the first scrape gave a p50 of 78 ms, not 50. `RollingSummary::add` drops samples older than its first bucket, and the storage hands over the newest block first (`metrics-exporter-prometheus-0.19.0/src/distribution.rs`, `metrics-util-0.21.0/src/storage/bucket.rs:718`). Count and sum stayed right, and a histogram that already had a bucket was right `[run]`. From the code, it can recur after about 60 s without traffic.

## 2. Uptime probing

### Java and `reqwest` side by side

| Behaviour | Java today | `reqwest` defaults | Port must |
| --- | --- | --- | --- |
| Redirects followed | 4; the fifth 3xx is **the answer**, so a redirect loop is a success with status 302 (`[JDK] RedirectFilter.java:46,134`, `[run]`) | 10, then an error | loop with a limit of 4 hops |
| `https` to `http` | not followed; the 302 is the answer, a success `[run]` | followed | stop and return the 3xx |
| `http` to `https` | followed | followed | follow |
| Other scheme (`ftp:`) | not followed, success `[run]` | error | stop and return the 3xx |
| 3xx codes followed | 301, 302, 303, 307, 308 only (`RedirectFilter.java:106`) | same five | same |
| 3xx without `Location` | **failure**, kind `other` `[run]` | success with 302 | fail |
| Invalid `Location` | **failure**, kind `other` `[run]` | success with 302 | fail |
| Timeout | per hop, up to the headers. Three redirects of 0.8 s each with a 2 s timeout succeeded after 3.2 s (`MultiExchange.java:420,456`, `[run]`) | `.timeout()` covers all hops and the body; failed at 2.0 s | `tokio::time::timeout` around each `send()` |
| Latency | start to final headers, all hops, body excluded (`uptime/UptimeProber.java:48,57`) | same if measured after `send()` | same |
| Protocol, `https` | ALPN, HTTP/2 or 1.1 | same with `http2` feature | same |
| Protocol, `http` | 1.1 plus `Connection: Upgrade, HTTP2-Settings`, `Upgrade: h2c`, `HTTP2-Settings` `[run]` | plain 1.1 | plain 1.1; not worth copying |
| Request headers | `User-Agent: Java-http-client/25.0.5.1`, no `Accept` `[run]` | no `User-Agent`, `Accept: */*` | decision C |
| `Referer` on redirects | never `[run]` | sent `[run]` | `.referer(false)` |
| `user:pw@` in the URL | ignored, no `Authorization` `[run]` | sent as Basic auth, removed from the final URL `[run]` | strip before sending, keep the text |
| Proxy | only `-Dhttp.proxyHost` style properties. `HTTP_PROXY` ignored `[run]` | `HTTP_PROXY` and similar used `[run]` | `.no_proxy()`, or decision D |
| Addresses tried | the first one only, IPv4 before IPv6 (`Utils.java:1052`, [JDK networking properties](https://docs.oracle.com/en/java/javase/25/docs/api/java.base/java/net/doc-files/net-properties.html)) | all, with a 300 ms fallback between families (`hyper-util-0.1.22/.../connect/http.rs:229`) | decision E |
| DNS cache | process-wide, 30 s for hits (`[JDK] sun/net/InetAddressCachePolicy.java:53`), 10 s for misses (`java.security:354`) | none | none; probes then see DNS changes sooner |
| Large headers | over 384 KB is a failure `[run]` | 500 KB accepted `[run]` | ignore |
| `Content-Encoding: gzip` | not decoded, excerpt is raw bytes `[run]` | same **only while no crate enables the `gzip` feature** | assert it in a test |

### Failure Kinds

`uptime/UptimeProber.java:92` walks the cause chain: DNS, timeout and TLS win over connection failures, whatever the nesting. Mapping that worked in the prototype `[run]`:

| Kind | Java cause | Rust test |
| --- | --- | --- |
| `dns` | `UnresolvedAddressException`, `UnknownHostException` | a custom `dns_resolver` that returns our own error type. Without one, only the text `dns error` identifies it |
| `timeout` | `HttpTimeoutException`, including connect | our `tokio` timeout elapsed |
| `tls` | any `SSLException` | the TLS error, **nested two `io::Error`s deep** (trap 7) |
| `connection_refused` | any `ConnectException` | `reqwest::Error::is_connect()` after the three above. This covers "no route" and "network unreachable", as in Java by class; those two were not run |
| `http_status` | status 400 or above | same |
| `other` | the rest: reset, closed, bad status line, bad header, bad redirect | same |

### Error text that users see

`e.toString()` cut at 500 UTF-16 units is stored in `uptime_check.error` and `uptime_incident.last_error` (`uptime/UptimeProber.java:73,192`, `uptime/UptimeCheckService.java:50,143`). It then shows up in:

- the failed Check under "Error" (`ui/src/app/pages/uptime/failure-details.ts:37`)
- the Incident timeline and the "Down" banner (`uptime-monitor.html:118`, `uptime.html:51`)
- `incident.failure_reason` in Generic JSON, "Failure" in the Teams card
- the MCP Tools `error` and `last_error`, and the "Test connection" answer

| Case | Text today `[run]` | Reproducible? |
| --- | --- | --- |
| Refused ("no route" was not run) | `java.net.ConnectException` (no message) | yes, constant |
| DNS | `java.net.ConnectException` (the same text) | yes, constant |
| Connect timeout | `java.net.http.HttpConnectTimeoutException: HTTP connect timed out` | yes, constant |
| Response timeout | `java.net.http.HttpTimeoutException: request timed out` | yes, but Java picks between the two by whether the connection was up, TLS included |
| HTTP status | `HTTP 503` | yes, Outpost's own |
| Closed or reset before a response | `java.io.IOException: HTTP/1.1 header parser received no bytes` | yes, constant |
| Untrusted certificate | `javax.net.ssl.SSLHandshakeException: (certificate_unknown) PKIX path building failed: sun.security.provider.certpath.SunCertPathBuilderException: unable to find valid certification path to requested target` | in part: the TLS library must tell this case apart |
| Expired certificate | `...(certificate_expired) PKIX path validation failed: java.security.cert.CertPathValidatorException: validity check failed` | in part |
| Wrong host name | `...(certificate_unknown) No subject alternative DNS name matching localhost found.` | in part |
| Other TLS failures (alerts, no shared cipher, protocol version) | JSSE's wording | **no** |
| Broken responses | `java.net.ProtocolException: Invalid status line: "hello there"`, `Invalid header value "Server: a b"`, `Header size too big: ...` | **no**: hyper's parser does not expose the offending bytes |
| Bad `Location` | `java.io.IOException: java.lang.IllegalArgumentException: Illegal character in authority at index 10: ...` | only with the ported URI parser |
| HTTP/2 resets and GOAWAY | not run | assume **no** |

`notification_history.error_detail` has the same kind of text, cut at 1,000 units (`notifications/WebhookSender.java:67,91`). It is shown in the channel's history and its test result (`notification-channels.html:214,295`).

ADR-004 protects "Outpost's own error messages". These are the JDK's, so decision B is open.

## 3. Traps

### Uptime

1. **Redirect loops are "up" in Java.** `uptime/UptimeProber.java:82`. A site stuck in a login redirect is a success with 302. `reqwest` defaults would open Incidents on the day of the upgrade. Follow at most 4, then judge the 3xx, which is below 400.
2. **Missing or bad `Location` is "down" in Java**, "up" with `reqwest`. Fail with kind `other`.
3. **The timeout restarts at every hop.** `uptime/UptimeProber.java:53`. ADR-0029 reads as if it covered the whole probe. Only the excerpt has an absolute deadline (`:49,122`). A total timeout would turn slow redirect chains into failures.
4. **Never use `reqwest`'s `.timeout()` here.** It covers the body, and a stalled error page would then lose status, headers and `HTTP 500`.
5. **`rustls` refuses certificates and ciphers that Java accepts.** With the private CA trusted, Java returned 200 for all three and `rustls` failed `[run]`:
   - TLS 1.2 server with only CBC ciphers (`ECDHE-RSA-AES128-SHA256`): `HandshakeFailure`
   - a self-signed certificate that is its own CA (what `openssl req -x509` makes): `CaUsedAsEndEntity`
   - a certificate with only a `CN` and no `subjectAltName`: not valid for any name

   OpenSSL's command line accepted the first two and refused the third. Internal services are a documented use (ADR-0029), so these are real monitors.
6. **`java.net.URI` is not `url::Url`.** `uptime/UptimeProber.java:164`, `notifications/NotificationChannelController.java:211`. Observed `[run]`:
   - Java rejects as not a URI: spaces, `|`, `^`, `"`, `\`, `%zz`. `url` accepts all but the space in a host.
   - Java finds no host, so "url must have a host": `my_service`, `bücher.example`, `127.1`, `https:example.com`, `https:///path`. `url` accepts them all.
   - Java accepts port 99999 at save time; `url` refuses to parse it. Such a row must still give a recorded failure, not a panic.
   - Uptime requires a lowercase scheme and does not trim before checking. Channels ignore case and trim first.
7. **TLS errors hide from a plain cause walk.** The `rustls::Error` sits in an `io::Error` in another `io::Error`, and `source()` skips it. A naive port records `connection_refused` for every certificate problem. Loop over `io::Error::get_ref()` `[run]`.
8. **`final_url` must not be normalized.** `uptime/UptimeProber.java:65` stores `response.uri().toString()`. `url` turns `https://example.com` into `https://example.com/`, and the UI shows "Ended at" whenever the two strings differ (`failure-details.ts:71`). Keep the original string until a redirect replaces it. Java also keeps `:443`, `user:pw@`, `ä` and `#frag` in it `[run]`.
9. **A partial error body is thrown away.** `uptime/UptimeProber.java:117,128`. If the body breaks off or stalls before 2,048 bytes, the excerpt is null. Do not store what did arrive.
10. **Bytes, then text.** Cut the excerpt at 2,048 **bytes**, decode as UTF-8 with replacement whatever the charset says, then turn NUL into U+FFFD (`:134-143,188`). Header values are Latin-1: `HeaderValue::to_str()` fails on `sérv`, which Java stores (`[run]`). Take the first of repeated headers.
11. **One connection pool per probe.** `uptime/UptimeProber.java:50,76`. A shared pool hides handshakes; a disabled pool adds one per redirect to the same host. Both shift the daily average latency. Build one client per probe and share only the TLS configuration (`tls_backend_preconfigured`), which also keeps session resumption as today.
12. **A shutdown must not record a failed Check.** Java interrupts running probes, `probe` returns `OTHER "interrupted"`, and `recordResult` still runs (`uptime/UptimeProber.java:68`, `uptime/UptimeScheduler.java:215-226`). Whether that insert succeeds on an interrupted thread was not tested. In Rust, drop the task before it records.
13. **Claim before probing, and free the in-flight slot on every exit.** `uptime/UptimeScheduler.java:116-142,199`. Use a drop guard, so a panic frees it too. The first failed tick is logged once and then silent until recovery (`:176-185`). SQLState 23503 is a deleted monitor and logs at `debug` (`:204`).

### Notifications

14. **Payload bytes differ only in hex case.** Jackson writes `\u001B`, `serde_json` writes `\u001b`; neither escapes `/`, `<`, U+007F or U+2028 `[run]`. The meaning is equal. Null keys are written in Generic JSON (`GenericJsonFormatter.java:44-46`), blank facts are left out in Teams (`TeamsAdaptiveCardFormatter.java:118`).
15. **Do not send `Referer`.** A webhook URL is a credential (ADR-0006). `reqwest` sent the full URL to the redirect target; Java sends none `[run]`.
16. **POST redirects:** 301, 302 and 303 become a GET without a body, 307 and 308 repeat the POST. Both clients do this `[run]`. The redirect limits above apply here too.
17. **Attempts and waits:** 3 attempts, 500 ms then 1,000 ms (`backoffMillis * attempt`), 10 s per hop to the headers, 10 s connect, success only on 2xx (`WebhookSender.java:20-75`). A 3xx left over after the redirect limit is retried like any failure. A zero or negative backoff means no wait.
18. **Java waits for the response body, without a limit.** The `discarding()` handler completes at the end of the body, and the timeout covers only the headers. A receiver that stalls its body holds the delivery and leaves the row `pending`. Rust should decide at the headers.
19. **Channels of one Notification are sent one after another, and one failure skips the rest.** `NotificationService.java:161-184,116`. A slow receiver delays the next channel. Keep it, or change it knowingly.
20. **Rate cap:** count and insert under `pg_advisory_xact_lock(0x4E4F5449, hash)` with the hash as `(id ^ (id >>> 32))` cut to 32 bits, committed before the send (`:206-237`). Test sends skip the cap but **count towards it** (`:250`), because the count takes every row that is not `suppressed`.
21. **Cutting text:** 500 and 1,000 are UTF-16 units. Count with `encode_utf16()`, not bytes or `char`s. Java can cut a surrogate pair in half, and such a half becomes `?` when encoded `[run]`; stop one unit earlier instead.
22. **`trim()` and `isBlank()` differ from Rust.** Java's `trim` removes every character up to U+0020, control characters included, and keeps Unicode spaces such as U+00A0. Rust's `str::trim` removes the Unicode spaces and keeps most control characters. This affects stored channel names, URLs and environment names (`NotificationChannelController.java:85-91,251`, `uptime/UptimeController.java:82-86`).
23. **An environment name with a comma is stored as two.** The filter goes through `String.join(",")` and `string_to_array` (`NotificationChannelController.java:82,91`). Binding a real array fixes a bug, and changes what is stored.
24. **`downtime_human`** is whole seconds as `2h 5m 30s`, `5m 0s`, `7s`, never days (`NotificationText.java:13`). `downtime_seconds` rounds down and can be negative; the text cannot.

### Retention and health

25. **A step's timeout covers the whole transaction.** `TransactionTemplate.setTimeout` hands each statement what is left (Spring's documented behaviour, not run). `SET LOCAL statement_timeout` starts again for every statement, so the txn/span step with three deletes could take 90 s (`retention/DataRetentionService.java:65-67,175-184`). Set the remainder before each statement, or cancel from a deadline. Treat SQLState 57014 and our own deadline alike as "deferred" (`:204`).
26. **`setting.data_retention_last_run` must stay readable by Java** (ADR-003): the same snake_case keys, `finished_at` as an ISO string (`retention/RetentionRuns.java:26`). An unreadable value is ignored with a warning, not an error (`:41`).
27. **Run at 02:00 UTC, recomputed after each run.** Java uses a fixed 24 h rate from the first run (`DataRetentionScheduler.java:50-53`), which drifts from the wall clock. Recomputing gives the documented time. Notification history (30 days) and uptime history (90 days) are cleaned even when the policy is off (`:73,94`).
28. **`tokio::time::interval` bursts after a pause** (`tokio-1.55.0/src/time/interval.rs:177`). Java's fixed-delay loops (uptime, watchdog, spool sweep) sleep after the work: use `sleep`. The health sampler and live-tail heartbeat are fixed-rate.
29. **The health probe's 5 s includes waiting for a pool connection** (`health/DatabaseProbe.java:36-44`). Wrap acquire and query together.
30. **`alive_workers` must be able to fall.** Java survives exceptions and loses a worker on an `Error` (`ingest/IngestWorkers.java:109-127`). In Rust, catch panics per batch, count `JoinHandle::is_finished()`, and never build with `panic = "abort"`.
31. **`LogThrottle` keeps 1,000 keys and drops the oldest inserted** (`logging/LogThrottle.java:11-43`). Its suppressed count belongs to the window that just ended.

## 4. Schedulers, start and stop

The phase numbers are constants in Spring Boot 4.2.0 (`WebServerApplicationContext`) and `ingest/IngestWorkers.java:29`. Lower phases start first and stop last.

| Phase | Component | Stop today |
| ---: | --- | --- |
| 2147481598 | `IngestWorkers` | drains up to `OUTPOST_INGEST_SHUTDOWN_TIMEOUT` (25 s), warns with the number lost |
| 2147481599 | web server | closes the port |
| 2147482623 | graceful HTTP shutdown | waits for running requests, up to `OUTPOST_SHUTDOWN_PHASE_TIMEOUT` (30 s) |
| 2147483647 (default) | `LogTail`, `UptimeScheduler`, `NotificationService`, `DataRetentionScheduler`, `HealthSampler`, `IngestWatchdog`, `SpoolReaper` | interrupted at once, nothing awaited |

What this order guarantees, and Rust has to rebuild by hand:

- **Start:** migrations, then ingest workers, then the port, then the schedulers. Weekly partitions and the first admin come **after** the port opens (`db/PartitionManager.java:51`, `auth/AdminBootstrap.java`; Spring's `finishRefresh` starts the lifecycle before it publishes `ContextRefreshedEvent`). `/readyz` must stay `503` until they are done. Creating both before opening the port is simpler and safe.
- **Stop on `SIGTERM`:**
  1. `/readyz` answers `503`.
  2. Close live tails. Otherwise `axum`'s graceful shutdown waits for those endless responses.
  3. Cancel the schedulers and drop unsent Notifications.
  4. Finish HTTP requests. `axum::serve(..).with_graceful_shutdown` has no time limit of its own `[crate]`, so wrap it in the phase timeout.
  5. Drain ingest for its own timeout.
  6. Flush `sentry`, then close the pool.
- **Issues stored during the drain send no Notification**, because `NotificationService` has already stopped (`NotificationService.java:96`). Keep: ADR-0005 allows it.
- **Install handlers for both `SIGTERM` and `SIGINT`.** The binary will be PID 1 in the container, where Linux ignores an unhandled `SIGTERM`. Docker would then kill it after 60 s and the queue would be lost.
- Both timeouts accept Spring durations (`30s`, `5m`, `1h`, and by Spring Boot's documentation also `30000` and `PT30S`). The documentation promises only the first form (`configuration.md:11`).

## 5. Metrics

### Outpost's own

All are registered in `ingest/IngestMetrics.java:123-192` and `ingest/IngestQueue.java:38`. Names, types and suffixes come from a real scrape of the same definitions `[run]`.

| Prometheus name | Type | Labels |
| --- | --- | --- |
| `outpost_ingest_envelopes_total` | counter | `outcome` (5 values) |
| `outpost_ingest_otlp_requests_total` | counter | `signal` (`log`, `span`), `outcome` (5) |
| `outpost_ingest_items_total` | counter | `signal` (4), `outcome` (`accepted`, `rejected`) |
| `outpost_ingest_dropped_total` | counter | `stage` (`pipeline`, `store`) |
| `outpost_ingest_duplicates_total` | counter | |
| `outpost_ingest_spool_reaped_files_total` | counter | |
| `outpost_ingest_spool_reaped_bytes_total` | counter | (unit `bytes` is already in the name, not repeated) |
| `outpost_ingest_spool_write_failures_total` | counter | |
| `outpost_ingest_queue_depth`, `outpost_ingest_queue_capacity` | gauge | |
| `outpost_ingest_queue_wait_seconds`, `outpost_ingest_process_seconds`, `outpost_ingest_store_seconds` | summary | `signal` (4), `quantile` 0.5, 0.95, 0.99 |
| `outpost_ingest_batch_size`, `outpost_ingest_flush_rows` | summary | `quantile` 0.5, 0.95 |
| the five summary names + `_max` | gauge | `signal` where the summary has it |

- Each summary has `_count` and `_sum`. The `_max` gauges are not in our documentation, but alerts may use them.
- Every series exists at 0 from the start. Create them all at startup, or `increase()` misses the first event.
- **Windows** (`[run]` with a mock clock): quantiles return to 0 one minute after the last sample, `_max` after three. `check-system-health.md:45` says queue wait covers "the last two minutes", which matches neither.
- The health page needs the same numbers: counters since the oldest sample in 60 minutes, and p95 only for a signal whose `_max` is above 0 (`ingest/IngestMetrics.java:260-291`). An OTLP request that fails to decode counts as `malformed` in Prometheus but as a pipeline drop on the health page (`:202,272`).

### The framework's

| Metric | Who uses it |
| --- | --- |
| `http_server_requests_seconds` | named in `site/.../health-and-metrics.md:42` |
| `hikaricp_connections` | named in the same place |
| `hikaricp_connections_active`, `_pending`, `_timeout_total` | `server/scripts/ingest-readiness/harness.py:100-101` |
| `process_cpu_time_ns_total`, `jvm_*` | `harness.py:95-99` |
| `tomcat_*`, `logback_*`, `system_*`, `disk_*` | nobody in this repository |

- The README and `health/` use none of them, and the repository has no dashboards.
- `http_server_requests_seconds` carries `method`, `status`, `uri` (the route pattern), `exception`, `outcome` (spring-web 7.1.0) and `error` (Micrometer). I read these from the class files, not from a running Outpost.
- **ADR-002's measurement depends on this.** `harness.py` reads a missing metric as 0, so a Rust server would show 0 heap and 0 CPU without an error. It needs `process_cpu_seconds_total` and `process_resident_memory_bytes`, or the container's own figures.

The management port also serves `/actuator/health`, `/actuator/health/liveness`, `/actuator/health/readiness` and `/actuator/metrics` (`application.yaml:75-91`). The Kubernetes example uses the liveness path, so that one has to stay.

## 6. The system health endpoint

**It contains no JVM figures.** There is no heap, GC, thread or CPU value in `health/SystemHealthController.java:34-98`, in `ui/src/app/core/models.ts:688-785`, or on the page. Nothing has to be redefined. What is close:

| Field | Today | In Rust |
| --- | --- | --- |
| `alive_workers`, `worker_count` | live Java threads | tasks that have not finished (trap 30) |
| `stalled_seconds` | no progress for 60 s, checked every 15 s | same |
| `outpost_version` | `BuildProperties` | compile-time constant, `X.Y.Z+dev` unless a build argument sets it |

The heap does decide two limits elsewhere, and both are documented:

- telemetry held by the workers: a sixteenth of the maximum heap (`pipeline/BatchLimitsConfiguration.java:13`, `configuration.md:135`)
- open connections: a sixteenth of the heap divided by 16 KB, at most 8,192 (`config/OpenConnectionLimit.java:48`, ADR-0063)

Rust has no maximum heap. Reading the cgroup's `memory.max` and taking a quarter of it as "the heap" keeps the documented numbers. That is decision H.

## 7. Self-monitoring (ADR-0061)

| Need | Java today | `sentry` 0.49.6 |
| --- | --- | --- |
| Off by default | the switch forces `sentry.dsn=false` (`selfmonitoring/SelfMonitoringSwitch.java:24`) | **`sentry::init` falls back to `SENTRY_DSN`, `SENTRY_RELEASE`, `SENTRY_ENVIRONMENT`, `HTTP_PROXY` and `SSL_VERIFY`** (`sentry-0.49.6/src/defaults.rs`, `[run]`). Do not call `init` at all without our DSN, and set release and environment explicitly |
| Sampling | `RequestSampler.java:19`: 0 outside five path prefixes and for `live=true`; then the caller's decision; then the rate | `traces_sampler` receives the caller's decision and custom data. The middleware sets a `traced` flag. An ingest request with a sampled caller sent nothing, an API request was sent `[run]` |
| Background work untraced | no request, so 0 | the same sampler returns 0 without the flag. Needed, because `SpanLayer` starts a transaction for any root span |
| Transaction name | `GET /api/internal/issues` (route pattern) | build it from `axum`'s `MatchedPath`; the middleware must run after routing |
| URL scrubbing | `RequestScrubber.java:36`: only method and path, `/invite/` and `/reset/` masked | `SentryHttpLayer` keeps headers such as `Referer`, and only removes user and password from the URL (`sentry-tower-0.49.6/src/http.rs`). **There is no `before_send_transaction`**. Scrub before the request is attached, and again in `before_send` and `before_breadcrumb` |
| SQL spans | p6spy: `db.query`, `db.sql.transaction.begin/commit/rollback`, text with placeholders | `sqlx` 0.9.1 emits log events, not spans. Open a `db.query` child span in our own query wrapper, with the statement as the description |
| No row data | `logServerErrorDetail=false` (`SelfMonitoringSwitch.java:21`) | `sqlx`'s `Display` leaves out `DETAIL`, its `Debug` prints it. `tokio-postgres`'s `Display` prints it. Log SQLState and message only |
| Logs, breadcrumbs, Issues | logback at `debug`, `info`, `error` (`application.yaml:70-73`) | `LogLayer` for our own crate at DEBUG, `BreadcrumbLayer` at INFO, `ErrorLayer` at ERROR. The combined `SentryLayer` is deprecated |
| Console stays at INFO | `logging.threshold.console` | a filter per layer |
| Refused access is not an Issue | drops `AccessDeniedException` | do not log it at `error!` |
| Release | `outpost@<version>` | same string |

- **Issue grouping:** logback sends the message template, so ids do not split Issues. With `tracing`, put ids in fields and keep the message constant. About 100 log calls at `info` and above are affected.
- **Lost:** Java stack traces on Issues. Rust errors carry none, so at best Issues show where the line was logged.
- Isolate scopes per request (`NewSentryLayer`), or breadcrumbs mix between concurrent requests.
- The `/api/internal/self-monitoring` answer (`UiMonitoringController.java`) has no SDK in it and ports directly, `204` included.
- Sending to a real Installation was not tested, and neither was `sentry`'s own HTTP transport.

## 8. Logging

Operators see Spring Boot's default format on stdout, at `INFO`, with nothing set by Outpost:

```
2026-12-20T18:09:55.868+01:00  INFO 62044 --- [outpost] [    Test worker] dev.outpost.bench.IngestBenchmark        : Starting ...
```

- The pattern is in `defaults.xml` of `spring-boot-4.2.0.jar`: ISO time with milliseconds and zone, level padded to 5, process id, thread cut to 15, logger shortened to 40. Colours only on a terminal. Stack traces follow the line.
- **Our documentation describes no log setting**: no level, no format, no JSON (`configuration.md`). Spring's `LOGGING_LEVEL_*` and `LOGGING_STRUCTURED_FORMAT_CONSOLE` work today, undocumented, and end with ADR-003.
- The health page tells admins to "check the server log" for nine of its reasons (`health-reasons.ts`), so lines must stay readable and name the cause.
- **`sqlx` logs statements slower than 1 s at `WARN`** by default, with their text (`sqlx-core-0.9.1/src/connection.rs:204`). That would be new output on operators' consoles. Turn it off or decide on it.

## 9. Decisions for the owner

**A. TLS library for probes and webhooks.**
OpenSSL behaves like Java for old ciphers and self-signed certificates, at the price of a C library to patch. `rustls` is the simpler build but marks such internal servers as down after the upgrade. I recommend OpenSSL, because a false Incident is worse than a bigger image. OpenSSL was only checked with its command line on macOS; test it through `reqwest` on Linux before settling. Certificates with only a `CN` stop working either way.

**B. The stored error text.**
Choose between (1) copying the JDK's constant strings, such as `java.net.ConnectException`, and (2) new plain messages, such as `connection refused`. Old rows keep the old text in both cases. `failure_reason` in the Generic JSON payload is described as "the HTTP status, or the error", with no fixed wording. I recommend plain messages, listed as one accepted difference in the port. A Java class name from a Rust server helps nobody.

**C. `User-Agent`.**
Today receivers see `Java-http-client/25.0.5.1`, which changes with each JDK. Firewalls may allow it by name. I recommend `Outpost/<version>` for both probes and webhooks, with an upgrade note.

**D. Private CAs and proxies.**
Both work today only through `JAVA_TOOL_OPTIONS`, undocumented, and stop with ADR-003. For CAs, `SSL_CERT_FILE` and `SSL_CERT_DIR` are the usual replacement; `rustls-native-certs` 0.8.5 reads them, and they **replace** the system roots, like Java's `trustStore` did. For proxies, reading `HTTP_PROXY` could silently reroute probes on hosts that set it for other software. I recommend documenting the certificate variables, and no proxy support until someone asks.

**E. Hosts with several addresses.**
Java tries one address and fails. Rust can try them all, which opens fewer Incidents when one of several servers is down. I recommend matching Java for the port and changing it later as a product decision. `localhost` also keeps meaning `127.0.0.1` only.

**F. Log format.**
Keep Spring's line layout, or take a new one? ADR-004 does not mention logs. I recommend keeping time, level and logger in the same places and dropping process id, application name and thread. Also decide whether to add an `OUTPOST_LOG_LEVEL` setting: without it, operators lose the only way to raise the level.

**G. HTTP and pool metrics.**
ADR-004 says the JVM's metrics go. `http_server_requests_seconds` and `hikaricp_connections` are not the JVM's, and we document both. I recommend keeping `http_server_requests_seconds` with `method`, `status`, `uri` and `outcome`, and keeping the `hikaricp_connections*` names although the pool is no longer Hikari. Renaming them would break alerts for no gain. Drop `tomcat_*`, `logback_*` and `/actuator/metrics`.

**H. Limits that follow the heap.**
Keep "a sixteenth of the heap" by treating a quarter of the container's memory as the heap, or set new limits after the memory measurement of ADR-002? I recommend the first until then, so that the measurement compares equal limits.

**I. Fix or copy these Java faults?**
I recommend fixing all five, each as a listed difference:

- Environment names with commas split in channel filters (trap 23)
- a stalled webhook response holds its delivery (trap 18)
- the daily cleanup drifts from 02:00 (trap 27)
- a shutdown may record a failed Check (trap 12)
- the documentation's "two minutes" for queue wait (section 5)

## 10. Not verified

- Any Rust behaviour on Linux: TLS error texts, trust store loading and `getaddrinfo` order there.
- HTTP/2 failures, and HTTP/2 targets in general.
- The exact label sets and extra series of the framework's metrics on a running Outpost.
- Spring's readiness state changes during start and stop, which I know from its documentation but did not re-check.
- Memory cost of any of these crates.

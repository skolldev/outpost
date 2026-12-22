# Open connections are limited by the heap

Tomcat allows 8,192 open connections and keeps two 8 KB buffers for each, 128 MB in all. That is the whole heap of a container with 512 MB. When 2,000 requests a second arrived at such an Outpost, connections piled up until Java ran out of memory.

## Decisions

- **Connection buffers may fill a sixteenth of the maximum heap, up to Tomcat's 8,192 connections.** That is about 500 connections at 512 MB, 1,000 at 1 GB and 8,192 from 8 GB. 200 threads do the work, so every further connection only waits.
- **`OUTPOST_MAX_CONNECTIONS` overrides the limit.** It is named after what it limits, not after Tomcat, so it outlives a change of web server. Outpost does not start with a value below 1: Tomcat reads -1 as no limit, which is what this decision prevents.
- **`server.tomcat.max-connections` still applies when `OUTPOST_MAX_CONNECTIONS` is not set.** Spring already honoured it in Outpost 0.6, so an installation that uses it keeps its limit after an upgrade. It is not documented, and `OUTPOST_MAX_CONNECTIONS` wins when both are set.
- **Up to 1,000 more connections wait in the kernel** (`server.tomcat.accept-count`), where they use no heap. With Tomcat's default of 100, a burst that 1 GB can absorb overflowed that queue, and 8 to 16% of its requests failed.
- **Once half the limit is in use, a response closes its connection.** Idle keep-alive connections count towards the limit, and 990 idle clients locked everyone else out for the 60 seconds Tomcat keeps them. This also makes connections take turns under load, so a health probe gets one.
- **The keep-alive timeout stays at 60 seconds.** A shorter one makes it more likely that a reverse proxy reuses a connection at the moment Outpost closes it, which fails a request. An announced close has no such race.
- **A connection that sends nothing closes after 20 seconds**, not Tomcat's 60. It never gets a response that could close it, so it holds its place until this timeout. The timeout also applies to a client that stalls while sending or reading.
- **The Kubernetes liveness probe uses the management port.** At the limit, `/healthz` waits like any other request, and a restart loses the queue. Readiness stays on the main port, because it should fail while that port is not answering.

## Consequences

- **Once both are full, new connections fail** instead of getting a `429`. Refusing them politely would need the buffers the limit saves.
- **Clients that connect and send nothing can still fill the limit** and lock others out. With 700 such connections at 512 MB, a new client got its first answer after 23 seconds. With Tomcat's 60 seconds it took 63.
- **Above half the limit, a response of unknown length is not chunked**, because Tomcat leaves chunking out once a response says `Connection: close`. The end of the connection marks its end, so a client cannot tell from HTTP alone that such a response was cut off.
- **The limit alone does not make 512 MB safe.** While a full queue of 50,000 envelopes was stored, one of six runs with this limit and accept queue still ran out of memory. The queue takes about 16 MB of the heap, the 200 request threads about 25 MB, and the rest was parsed telemetry in the ingest workers. That now has its own share of the heap (ADR-0021).

## Considered options

- **A fixed limit.** One line of configuration. Rejected: what fits 512 MB is needlessly low for a large installation.
- **An eighth of the heap.** It ran out of memory while a filling queue was stored, in one of two runs.
- **More heap instead of a limit.** With 512 MB, the kernel killed the container at 50%, and at 37.5% it still restarted in two of three runs. Together with the limit, 37.5% did not restart in six runs and accepted more, but took up to 503 of 512 MB. At 1 GB it brought nothing. The default stays at 25%, and the limit follows whatever heap is set.

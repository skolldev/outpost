# Open connections are limited by the heap

Tomcat allows 8,192 open connections and keeps two 8 KB buffers for each, 128 MB in all. That is the whole heap of a container with 512 MB. When 2,000 requests a second arrived at such an Outpost, connections piled up until Java ran out of memory.

## Decisions

- **Connection buffers may fill a sixteenth of the maximum heap, up to Tomcat's 8,192 connections.** That is about 500 connections at 512 MB, 1,000 at 1 GB and 8,192 from 8 GB. 200 threads do the work, so every further connection only waits. `server.tomcat.max-connections` overrides the limit.
- **Up to 1,000 more connections wait in the kernel** (`server.tomcat.accept-count`), where they use no heap. With Tomcat's default of 100, a burst that 1 GB can absorb overflowed that queue, and 8 to 16% of its requests failed.
- **Once half the limit is in use, a response closes its connection.** Idle keep-alive connections count towards the limit, and 990 idle clients locked everyone else out for the 60 seconds Tomcat keeps them. This also makes connections take turns under load, so a health probe gets one.
- **The keep-alive timeout stays at 60 seconds.** A shorter one makes it more likely that a reverse proxy reuses a connection at the moment Outpost closes it, which fails a request. An announced close has no such race.
- **The Kubernetes liveness probe uses the management port.** At the limit, `/healthz` waits like any other request, and a restart loses the queue. Readiness stays on the main port, because it should fail while that port is not answering.

## Consequences

- **Once both are full, new connections fail** instead of getting a `429`. Refusing them politely would need the buffers the limit saves.
- **512 MB can still run out of memory** while a full queue of 50,000 envelopes is stored: it did in one of six runs. The queue takes about 16 MB of the heap, the 200 request threads about 25 MB, and each ingest worker holds up to 500 parsed events, whose size is not bounded (ADR-0021).

## Considered options

- **A fixed limit.** One line of configuration. Rejected: what fits 512 MB is needlessly low for a large installation.
- **An eighth of the heap.** It ran out of memory while a filling queue was stored, in one of two runs.
- **More heap instead of a limit.** With 512 MB, the kernel killed the container at 50%, and at 37.5% it still restarted in two of three runs. Together with the limit, 37.5% did not restart in six runs and accepted more, but took up to 503 of 512 MB. At 1 GB it brought nothing. The default stays at 25%, and the limit follows whatever heap is set.

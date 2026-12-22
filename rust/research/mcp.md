# The MCP endpoint in Rust: `rmcp` or our own

Covers `/mcp`, and `/api/agent` where it shares code. Researched 2026-12-22.

**How to read the evidence**

- Paths without a prefix are in this repository; `query/` and `auth/` are under `server/src/main/java/dev/outpost/`.
- `[SAI]` is Spring AI 2.1.0, file [`WebMvcStreamableServerTransportProvider.java`](https://github.com/spring-projects/spring-ai/blob/v2.1.0/mcp/transport/mcp-spring-webmvc/src/main/java/org/springframework/ai/mcp/server/webmvc/transport/WebMvcStreamableServerTransportProvider.java).
- `[JSDK]` is the MCP Java SDK 2.2.0, the version Gradle resolves, under [`mcp-core/…/modelcontextprotocol/`](https://github.com/modelcontextprotocol/java-sdk/tree/v2.2.0/mcp-core/src/main/java/io/modelcontextprotocol).
- `[RS]` is `rmcp` 3.16.0, under [`crates/rmcp/src/`](https://github.com/modelcontextprotocol/rust-sdk/tree/rmcp-v3.16.0/crates/rmcp/src). `tower.rs` is `transport/streamable_http_server/tower.rs`.
- `[2025]` and `[2026]` are the specification's Streamable HTTP pages for [2025-11-25](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports) and [2026-07-28](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http).
- `[run]` was observed. The Java side was a small Spring Boot 4.2.0 app with the same MCP dependency, the same `spring.ai`, `spring.jackson` and `server` yaml, a security chain of the same shape and one fake tool. **Outpost itself was not started.** The Rust side was three `rmcp` setups and a hand-written prototype. All got the same 60 requests.

## 1. Recommendation

**Write it by hand: a stateless endpoint on axum that speaks the four protocol versions Java speaks, answers in plain JSON, and ignores the session id it is sent.** Port the Tools behind a registry that knows nothing about MCP, as `query/Tools.java` does today, so that changing to `rmcp` later touches one file.

Why not `rmcp`, although it works:

1. **What we need is small and no longer changes.** Six methods, and the revisions Java speaks are closed; new work goes into `[2026]`. The prototype was 63 dense lines including its test tool and auth. Expect 150 to 250 lines in the product, plus tests.
2. **ADR-004 wants exact status codes and messages.** Around `rmcp` that takes overrides and a wrapper, and some differences remain (section 3).
3. **It changes fast in parts we would not use.** 1.0 on 2026-03-03, 2.0 on 2026-06-29, 3.0 on 2026-07-28 ([crates.io](https://crates.io/crates/rmcp/versions)), then 24 more releases by 2026-12-17. Recent entries are mostly OAuth, clients, sessions and stdio ([changelog](https://github.com/modelcontextprotocol/rust-sdk/blob/rmcp-v3.16.0/crates/rmcp/CHANGELOG.md)).
4. **Its HTTP server had three high-severity advisories in 2026**, all in things a stateless endpoint of ours does not have or decides itself: [DNS rebinding](https://github.com/modelcontextprotocol/rust-sdk/security/advisories/GHSA-89vp-x53w-74fx) (before 1.4.0), a [session table leak](https://github.com/modelcontextprotocol/rust-sdk/security/advisories/GHSA-9pj6-vhgr-3mwh) (up to 1.7.0) and a [schema cache leak](https://github.com/modelcontextprotocol/rust-sdk/security/advisories/GHSA-4432-vg92-fqh6) (3.0.0 to before 3.6.0).
5. **Size**, a minor point: stripped release builds were 1.0 MB by hand and 3.6 MB with `rmcp`; memory after the same requests was 3.2 MB and 5.4 MB `[run]`. Part of that shrinks once other units pull in the same crates.

**What would change this answer: decision A.** If Outpost should also speak `2026-07-28`, take `rmcp` in stateless mode. It does both on one endpoint, its roadmap reports 100% of the official conformance scenarios for `2025-11-25` and `2026-07-28` ([ROADMAP.md](https://github.com/modelcontextprotocol/rust-sdk/blob/rmcp-v3.16.0/ROADMAP.md), their claim, not rerun here), and that revision has many more rules (section 5).

ADR-0016 rejected hand-rolling as the default because "MCP is a specification we do not control", and kept it as the fallback. Deviating from it needs an entry in `rust/DECISIONS.md`.

## 2. What the Java server does, and what to keep

**Keep** means clients or models see it. **Drop** means an accident of the Java stack; each drop needs the owner's yes under ADR-004 (decision C).

### Handshake

1. **Versions: `2024-11-05`, `2025-03-26`, `2025-06-18`, `2025-11-25`.** A known version is echoed. Anything else, `2026-07-28` included, gets `2025-11-25` and 200. `[SAI]:203`, `[JSDK] server/McpAsyncServer.java:277-289`, `[run]`. **Keep.**
2. **The answer is one JSON object, not SSE**, with an `Mcp-Session-Id` header holding a UUID. `[SAI]:628-631`, `[run]`. **Keep.**
3. **Capabilities are exactly `{"logging":{},"tools":{"listChanged":true}}`.** `logging` is always added by the SDK (`McpAsyncServer.java:178-181`), and `listChanged` is Spring AI's default. The yaml turns off resources, prompts and completions (`application.yaml`, `spring.ai.mcp.server.capabilities`). No list change is ever sent, because Tools are fixed at startup. `[run]`. **Keep**, without implementing notifications.
4. **`serverInfo` is `{"name":"outpost","version":…}` with no title.** The version is `spring.application.version`, which the boot jar takes from its manifest: the replica, built as `0.6.0+dev`, reported `0.6.0` `[run]`. So MCP shows the version **without** the `+…` suffix that build info carries (`server/build.gradle:11-20`). **Keep.**
5. **`instructions` come from `application.yaml`**, folded to one line. `ApprovedMcpSurfaceTest` compares them with `server/src/test/resources/approved-mcp-surface.json`. The Agent API returns the same string (`query/AgentApiController.java:42`). **Keep**, from one constant.
6. **Missing `protocolVersion`, `capabilities` or `clientInfo` are tolerated** (`[JSDK] spec/McpSchema.java:392-405`). **Keep.**

### Messages

7. **A request with a session is answered as SSE**, one event, then the stream closes: `id:<session id>`, `event:message`, `data: <json>`. `[SAI]:487-515,765-768`, `[run]`. **Drop:** answer `application/json`. Both revisions let the server choose and oblige clients to support both. The TypeScript 1.32.3 and 2.6.0, Python 2.4.0 and `rmcp` 3.16.0 clients called a tool over JSON, and Claude Code 2.1.335 connected and listed tools `[run]`, and `McpTestClient.unwrap` reads either.
8. **Notifications get 202 and no body**, unknown ones too. `notifications/cancelled` has no handler and does nothing (`McpAsyncServer.java:203-218`). `[run]`. **Keep.**
9. **`ping` and `logging/setLevel` answer `{}`.** `McpAsyncServer.java:227,252-255`, `[run]`. **Keep.**
10. **`tools/list` is one page.** A `cursor` is ignored and `nextCursor` is never sent (`McpAsyncServer.java:553-562`). Each Tool has `name`, `description`, `inputSchema` and `annotations {readOnlyHint:true, openWorldHint:false}`: no `title`, `outputSchema` or `_meta` (`query/McpToolConfiguration.java:26-29`, ADR-0056). Order is `@Order` on the Tool classes. **Keep**, order included: `[2026]` asks for a stable order so that prompt caches hit ([Tools](https://modelcontextprotocol.io/specification/2026-07-28/server/tools)).
11. **Schemas are hand-built.** Key order is `type`, `properties`, `required` (only when not empty), `additionalProperties` (`query/ToolDeclaration.java:16-28`). No `$schema`, no `format`. **Keep** (trap 2).
12. **A Tool result is `{"content":[{"type":"text","text":…}],"isError":…}`.** `isError` is always present, `false` included. No `structuredContent`, no `_meta`. `query/McpToolConfiguration.java:33-36`, `[run]`. **Keep.**
13. **Refused input, timeouts and failures are results with `isError:true`**, not JSON-RPC errors, with the sentences in `query/Tools.java:54-72`. The SDK's own input validation is off (`McpToolConfiguration.java:21-23`). **Keep.** The specification recommends the same ([error handling](https://modelcontextprotocol.io/specification/2025-11-25/server/tools#error-handling)).
14. **An unknown Tool is a JSON-RPC error with HTTP 200:** `-32602`, message `Unknown tool: invalid_tool_name`, data `Tool not found: <name>`. The message really contains the words `invalid_tool_name`; the SDK copied the specification's example. `McpAsyncServer.java:591-596`, `[run]`. **Keep.** ADR-0056 says that this error lists the current Tool names. That is true only on the Agent API (`AgentApiController.java:64-67`).
15. **An unknown method is `-32601`, `Method not found: <method>`, HTTP 200.** `McpStreamableServerSession.java:337,522-527`, `[run]`. **Keep.**
16. **`arguments` that is an array or a string, or `tools/call` without `params`, gets HTTP 200 with an empty event stream**: no answer at all, so the client waits for its own timeout `[run]`. **Drop:** answer `-32602`. Missing or `null` `arguments` mean `{}` (`McpToolConfiguration.java:31`). **Keep** that.
17. **Ids are strings or 64-bit integers**, echoed exactly. `null`, `1.5`, 2^63, a missing `jsonrpc` and a batch get 400. `McpSchema.java:260-266`, `[run]`. **Keep.** `serde_json` keeps 2^53+1 exact `[run]`.

### Sessions, GET and DELETE

18. **Java is stateful.** Sessions live in a map with no expiry, and Outpost sets no idle timeout, so they stay until DELETE or a restart. At 100,000 a new client gets 503 (`[SAI]:112,613-618,864-866`; the auto-configuration never sets one, [source](https://github.com/spring-projects/spring-ai/blob/v2.1.0/auto-configurations/mcp/spring-ai-autoconfigure-mcp-server-webmvc/src/main/java/org/springframework/ai/mcp/server/webmvc/autoconfigure/McpServerStreamableHttpWebMvcAutoConfiguration.java)). No Tool uses the session. **Drop** the state.
19. **Without a session id: 400. With an unknown one: 404. `initialize` with one: 400** `[run]`. **Drop:** ignore the header (section 4).
20. **GET opens a stream on which nothing is ever sent, not even response headers.** A client saw no status line for 4 seconds `[run]`. **Drop:** answer 405, which `[2025]` allows. All tested clients accept it `[run]`.
21. **DELETE is 200 with an empty body**, 400 without a session id, 404 for an unknown one `[run]`. **Keep** 200, always.
22. **No keep-alive** is configured (`keepAliveInterval` is null), and **no replay** exists: `Last-Event-ID` is accepted and ignored (`McpStreamableServerSession.java:249-253`). Nothing to port.

### HTTP

23. **Auth runs first.** No or an unknown token: 401 without `WWW-Authenticate`. A valid token without `telemetry:read`: **401, not 403**, with `Bearer error="insufficient_scope", scope="telemetry:read"`. `auth/SecurityConfig.java:83-96`, `[run]`. **Keep.** A UI session cookie does not open it: see `http-and-auth.md`.
24. **`Accept` must name both types literally, without parameters.** `*/*`, only one of the two, or `application/json;q=0.9` get 400 `[SAI]:434-441`, `[run]`. **Keep** 400 for a missing type. Accepting `q` values is safe leniency.
25. **`Content-Type` is not checked**: `text/plain` works `[run]`. **Keep** lenient.
26. **`MCP-Protocol-Version` is not checked**: `1999-01-01` with a session works `[run]`. **Drop:** `[2025]` says an unsupported version MUST get 400. This also makes the Claude Code probe work without sessions (trap 1).
27. **`Origin` and `Host` are not checked.** The validator is a no-op (`[SAI]:862`, `[run]`). Both revisions say servers MUST validate `Origin`: decision D.
28. **Transport error bodies are serialized Java exceptions**, about 18 KB with a full stack trace and `json_rpc_error` instead of `error` `[run]`. **Drop:** send a JSON-RPC error. No tested client reads these bodies for anything but a message.
29. **Only `/mcp` exactly.** PUT and OPTIONS are 404, not 405 `[run]` (in the replica, which has no SPA fallback: check on Outpost); `/mcp/` with a valid token falls through to the rest of the app. **Keep** 404 with an axum fallback on the route.
30. **The global SNAKE_CASE mapper does not touch protocol messages**, except the error bodies in 28. Field names stay camelCase (`inputSchema`, `isError`). The Agent API **is** snake_case: `input_schema` (`AgentApiController.java:30`). **Keep** both.

### Time and disconnects

31. **The limit is 15 seconds per statement, not per call.** `JdbcTemplate.setQueryTimeout` applies to each statement and SQLSTATE `57014` becomes the timeout sentence (`query/ToolSupport.java:48-55`). A Tool with several statements may take longer. **Keep** per statement: a `tokio::time::timeout` around the whole call would time out calls that succeed today.
32. **A disconnect does not stop a Tool in Java** `[run]`. With axum the handler future is dropped `[run]`. `[2025]` says a disconnect SHOULD NOT count as cancellation; `[2026]` says it MUST. Stopping a read-only query whose answer cannot be delivered is harmless, but dropping a Rust future does not by itself stop the statement in Postgres. Keep a server-side `statement_timeout`, and check that the chosen driver does not hand a busy connection back to the pool. **Not tested here**: no driver is chosen yet.

## 3. `rmcp` 3.16.0 against the needs

| Need | Supported? |
| --- | --- |
| Inside an axum router behind our auth | Yes. It is a `tower` service; `route_service("/mcp", …)` under a middleware worked `[run]` |
| Stateless or stateful | Both: `legacy_session_mode`. Stateless ignores `Mcp-Session-Id` and mints none `[run]` |
| JSON or SSE answers | JSON only when stateless, with `json_response` (`tower.rs:235-239`). Stateful is always SSE, for `initialize` too, plus an extra priming event `[run]` |
| Hand-built schemas verbatim | Yes: `Tool::new` takes a JSON map (`model/tool.rs`). Key order needs trap 2 |
| No input validation of its own | Yes. A hand-written `call_tool` gets the raw map. Only the shape of `params` is checked, with its own `-32602` text `[run]` |
| Structured content, `_meta` | Both are optional and absent unless set `[run]` |
| Version negotiation | Yes. `supported_protocol_versions` limits it, with Java's fallback rule `[run]` |
| Timeouts and cancellation | No server-side timeout: bring your own. `ctx.ct` fires on a disconnect when stateless, and on `notifications/cancelled` when stateful. The handler is **not** dropped, so it must watch the token (`service.rs:2142-2183`, `[run]`) |
| Conformance | See section 1 |

**It needs work to match Java** `[run]`:

- `Host` is limited to loopback **by default** (`tower.rs:347`). Without `disable_allowed_hosts()`, every client that uses a real hostname gets 403.
- Unknown methods answer with the bare method name as the message (`model.rs:725`). Matching means overriding every optional handler.
- A wrong `Accept` is 406 (Java 400), a wrong `Content-Type` 415 (Java accepts), PUT 405 (Java 404).
- Stateless DELETE is 405 (Java 200), and there is no session id on `initialize`.
- Bodies over 4 MiB get 413 (`tower.rs:55`).
- A disconnect logs at `ERROR` (`fail to response message`), which self-monitoring could turn into an Issue (ADR-0061).

## 4. Swapping the servers under connected clients

Sessions are in memory, so **every Java restart already loses them today**. Each client connected to Java and called a tool; then the server behind the port was replaced and the client called twice more `[run]`:

| Client | Java restarted (today) | Rust with sessions | **Rust, id ignored** |
| --- | --- | --- | --- |
| TypeScript SDK 1.32.3 and 2.6.0 | every call fails, 404 | every call fails, 404 | **works** |
| Python SDK 2.4.0 | every call fails, `Session terminated` | same | **works** |
| `rmcp` 3.16.0 | reconnects by itself | same | **works** |
| Claude Code 2.1.335 | reconnects and repeats the call once (read in its binary, not run) | same | works, by the same reasoning |

`[2025]` says that a client MUST start a new session on 404, but the TypeScript and Python SDKs leave that to the application. So **ignoring the session id makes the upgrade invisible**, and is better than today's restart. `[2026]` tells servers that no longer have sessions to do exactly this.

**Going back to Java (ADR-003)** is the weak spot. A client that connected to a Rust server without a session id gets Java's 400 `Session ID missing` until someone reconnects it; even `rmcp` did not recover. If Rust **mints a UUID on `initialize` and then ignores it**, Java answers 404 instead, `rmcp` recovered `[run]`, and Claude Code's rule for 404 applies. It also keeps `McpSurfaceIntegrationTest.java:120` green. So mint one. Clients on `2026-07-28` fail after a rollback in any case `[run]`.

Open GET streams end with the old server. The clients log one error, get 405 on the retry and carry on `[run]`.

## 5. Effort and risk of our own

**Rules that apply to the four old versions** (`[2025]`), all small: POST with one message, 202 for notifications, JSON or SSE, 405 for GET, 400 for a bad version header, `Origin`. Sessions, resumability, priming events and server requests are optional and we use none.

**Test plan:** the 60-request matrix as Rust tests; the existing Java test classes against the Rust binary (ADR-006), since `McpTestClient` speaks plain HTTP and `McpSurfaceCapsTest` uses the Java SDK's client; one run each with the TypeScript, Python and `rmcp` clients and Claude Code.

**What adding `2026-07-28` by hand would cost:** `server/discover`; `_meta` checks on every request; `Mcp-Method` and `Mcp-Name` compared with the body, with Base64 decoding; errors `-32020`, `-32021`, `-32022` with 400; 404 for unknown methods; `resultType` on every result, `ttlMs` and `cacheScope` on lists; `subscriptions/listen` if `listChanged` stays true. My estimate is 200 to 300 more lines that follow a moving target. That is the point where `rmcp` pays for itself.

### Traps

1. **Claude Code already tries the new protocol first.** Version 2.1.335 opens with `server/discover` at `2026-07-28`, and falls back to `initialize` after Java's 400 `[run]`. Answer it with a 4xx whose body is **not** one of the new error codes. With `-32600` all tested clients fell back `[run]`. `rmcp` limited to old versions answers `-32022`; the tested clients cope, but `[2026]` reads that code as "a modern server, do not fall back".
2. **`serde_json` sorts object keys** unless `preserve_order` is on `[run]`. That changes schemas, results and also an **error text**: with two unknown inputs, `ToolDeclaration.read` names the first one *sent*. The feature applies to the whole binary, so decide it once.
3. **Numbers print differently.** Java writes `1.0E10` and `1.0E-5`, `serde_json` writes `10000000000.0` and `0.00001`; an integer beyond 64 bits stays exact in Java and becomes a float in Rust; `1e400` is `Infinity` in Java and a parse error in Rust `[run]`. This shows up in `got …` refusals (`query/ToolInput.java:181-184`) and in result bytes, which count towards the 20,000 byte cap (`query/ResponseBudget.java:20`). ADR-004 compares values, so it matters for the refusal texts.
4. **Control characters**: Jackson writes `\u001F`, `serde_json` writes `\u001f` `[run]`. Same value and length.
5. **Lengths are UTF-16 units.** `ResponseBudget.cut` and its `…[+N chars]` markers count Java `char`s and avoid splitting surrogate pairs (`query/ResponseBudget.java:121-135`). Counting bytes or Rust `char`s gives other numbers.
6. **Compression.** Java never compresses these answers, because `text/event-stream` is not in its list `[run]`; JSON is (`application.yaml`, `server.compression`). Decide this in the shared compression layer.
7. **`tools/list` must stay under the caps** of ADR-0056 (12,288 bytes, 1,400 per Tool). Nothing in this proposal adds a byte.

## 6. Decisions for the owner

- **A. Which protocol versions at the cutover?** Recommended: the same four as Java, by hand. Alternative: add `2026-07-28` with `rmcp`. Claude Code would then use it at once: it did in the test. Tool texts stay the same, but list results gain `resultType`, `ttlMs` and `cacheScope`, and rolling back to Java breaks those clients until they reconnect. If you expect to want it within months, choose `rmcp` now instead of building both.
- **B. Stateless with a session id that is minted and ignored?** Recommended: yes. It is what keeps connected clients working. It differs from Java for a missing or unknown id: 200 instead of 400 and 404.
- **C. Accept the "Drop" items as known differences from ADR-004?** They are 7 (JSON instead of SSE), 16 (an error instead of silence), 18 and 19 (B), 20 (GET 405), 26 (400 for an unsupported version) and 28 (no Java stack traces). Recommended: yes to all.
- **D. Check `Origin`?** The specification says MUST; Java does not. A bearer token already stops a foreign page, since browsers do not attach it by themselves. Recommended: refuse with 403 when `Origin` is present and is neither the request's own host nor `OUTPOST_PUBLIC_URL`, but as a change after the port, because it could break a browser-based client that works today.
- **E. Fix `Unknown tool: invalid_tool_name`?** It is an SDK slip that models see. Recommended: keep it for the port, and change it afterwards to the Agent API's sentence, which is what ADR-0056 describes.

## 7. Not verified

- Outpost's real Tools, database and proxy setups. The wire behaviour comes from the replica and the sources.
- Claude Code's recovery after a 404, and Codex, Cursor, Gemini CLI and claude.ai connectors. Codex 0.166.0 is installed here, but which MCP client library it uses was not established.
- The official conformance suite was not run against any of the servers.
- Memory and binary sizes are from toy servers on macOS.

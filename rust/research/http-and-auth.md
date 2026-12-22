# HTTP and auth: axum, and what Tomcat, Spring and Jackson did for us
Paths without a prefix are under `server/src/main/java/dev/outpost/`; `application.yaml` is under `server/src/main/resources/`.

**How this was checked.** *[J]* marks behaviour observed on a throwaway Java app: the jars from the built `outpost.jar` (Spring Boot
4.2.0, Framework 7.1.0, Security 7.2.0, Tomcat 11.0.27, Jackson 3.1.8), the real `SecurityConfig`, `WebConfig`, `OpenConnectionLimit` and
`CrowdedConnectionValve`, the real yaml minus database, MCP and Sentry, and stub controllers with the same signatures. Outpost itself was
not started. *[R]* marks behaviour observed on throwaway Rust programs (axum 0.8.9, hyper 1.13.1, serde_json 1.0.157, argon2 0.6.0,
flate2, jiff 0.2.46). Everything else has a link or a file and line. "Not verified" means just that.

## Recommendation
**Yes: axum 0.8 on hyper 1 and tokio, but not with axum's defaults.** Nothing found needs a different base. Most of the work is behaviour
that no Rust framework gives, so another framework would not save it. Take axum for routing, handler signatures and SSE, and own five
things:

1. **The accept loop.** Do not use `axum::serve`: it builds its connection with fixed settings
   ([source](https://github.com/tokio-rs/axum/blob/axum-v0.8.9/axum/src/serve/mod.rs), line 391) and offers no connection limit, header
   limit or timeout. Use `hyper::server::conn::http1::Builder` directly. A 40-line loop with a semaphore, `max_header_size`,
   `header_read_timeout` and `Connection: close` when crowded worked [R]. HTTP/1 only: the Java connector has no `server.http2` setting
   either.
2. **A request gate** in front of everything (T1, T2), which also yields one canonical decoded path for both authorization and routing.
3. **Own extractors** for path ids, query parameters and JSON bodies. axum's `Path`, `Query` and `Json` give the wrong status or the wrong
   answer in most edge cases below.
4. **A lenient JSON layer** on top of `serde_json` (T20 to T28).
5. **Own response layers**: security headers, CORS, compression rule, static files.

Order of layers, outermost first. Each can answer and stop:

    gate (400/501) > security headers > CORS (200 preflight, 403) > session or token > path rules (401/403)
      > route (404) > method (405) > Content-Type (415) > path and query values, body (400) > admin role (403) > handler

`security headers > CORS` means the headers are also on CORS answers; the gate's own answers have none [J].

## Traps: request line and routing
**T1. Request lines that Tomcat refuses with 400.** All [J]; hyper let through most of them [R].

| Request | Java | hyper/axum default |
| --- | --- | --- |
| `%2F`, `%5C`, `%00`, `%zz` or invalid UTF-8 (`%C3`) in the path | 400 | decoded, or 400 from the extractor |
| raw `{ } [ ] \| " < > \ ^` or a backtick in path or query; `#` | 400 (tested: `{ } [ ] \| " #`) | accepted, except `"` |
| no `Host`, two `Host`s, `Host` with a space or an underscore | 400 | accepted |
| absolute-form URI with another host than `Host` | 400 | accepted |
| two equal `Content-Length` headers | 400 | accepted |
| head over 8 KB (`8100` byte header passed, `8300` did not) | 400 | 431 with `max_header_size`, else over 400 KB |
| more than 100 headers | 400 | 431 |
| `CONNECT` | 501 | not tested |
| `HTTP/2.0` in the request line | 505 | 400 |
| `Transfer-Encoding: gzip, chunked` | 501 | accepted |

The list of characters is Tomcat's `relaxedPathChars`, the refusal of `%2F` its `encodedSolidusHandling=reject` ([connector
docs](https://tomcat.apache.org/tomcat-11.0-doc/config/http.html)). An empty `Host:` is accepted [J]. hyper answers its own 400 and 431 before our code runs,
so the 431 cannot be turned into 400 without a patch.

**T2. Spring Security's firewall** (`StrictHttpFirewall`, on by default) answers 400, without security headers [J], to a path containing
`;` or `%3B`, `//`, `%25`, `%2E`, `%0A`, `%0D`, `%00`, U+2028, U+2029, or a `.` or `..` segment
([source](https://github.com/spring-projects/spring-security/blob/7.2.0/web/src/main/java/org/springframework/security/web/firewall/StrictHttpFirewall.java),
lines 94 to 167). Methods other than GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS, TRACE get 400, including lower-case `get`; `TRACE` gets
405 [J]. Order with T1 is not observable except in the body.

**T3. Release versions.** `artifacts/ReleaseCompatController.java:36` takes the version from the path. By T1 and T2, `a%2Fb`, `a%25b`,
`a%3Bb`, `a%2Eb` give 400 and `1.0%2Bx`, `app%401.0`, `a%20b`, `%C3%A9` work; `+` stays a plus [J]. axum decodes `a%2Fb` to `a/b` and
answers 200 [R]. All UI release endpoints take `version` as a query parameter (`query/ReleaseController.java:82-93`), so a slash is fine
there.

**T4. Decide on the decoded path, once.** Java decodes before it matches: `/api/%69nternal/issues/5` reaches the `/api/internal/**` rule
and gives 401 [J]. matchit compares static segments undecoded, so the same request misses every static route. Decode in the gate and use
that path for rules and routing. After T1 and T2 no decoded path can contain an extra slash, so this is safe. **Exception:**
`ApiTokenFilter.surface` uses the raw URI (`auth/SecurityConfig.java:130`), so `/api/%74ui/issues` with a valid token gives 401 with no
`WWW-Authenticate` [J].

**T5. Trailing slashes are significant.** `/api/internal/issues/5/` is 404; `/api/7/envelope` is 404; the artifact routes need theirs [J].
axum does the same [R].

**T6. `{projectId:\\d+}`** (`ingest/EnvelopeController.java:28`, `ingest/OtlpController.java:30`): ASCII digits only. `/api/abc/envelope/`
and `/api/-1/envelope/` are 404 for every method, `/api/007/…` is project 7, twenty nines is 400 [J]. In axum the route
`/api/{id}/envelope/` also takes `POST /api/internal/envelope/` and `/api/0/envelope/` [R]. Java: the first is 404 with a session, and the
second reaches the ingest handler as project 0, but only behind the `artifacts:write` rule [J].

**T7. 404 or 405.** 405 carries `Allow`. A path with no route falls to the SPA handler (T40), so `POST /foo` is **405** with `Allow: GET,
HEAD`, while `POST /api/nope` and `POST /foo.js` (inferred) are 404 [J].

**T8. HEAD and OPTIONS.** HEAD works on every GET with the GET's `Content-Length` [J]; axum does this too [R]. `OPTIONS` on a known path
is 200 with `Allow` and an empty body, 404 on an unknown API path, 401 without a session under `/api/internal/**` [J]. axum answers
OPTIONS with 405 [R]. The empty `Accept-Patch` header Spring adds can go.

**T9. Content-Type.** For JSON bodies: `application/json` with any known `charset`, any case, and `application/*+json` are taken. Missing,
empty, malformed, `text/plain`, `text/json`, a list, or an unknown charset is **415** [J]; axum's `Json` accepts the unknown charset [R].
The charset is otherwise ignored; Jackson detects UTF-8, UTF-16 and UTF-32 itself, and takes a byte order mark [J].
`query/AgentApiController.java:57` takes `application/json` only, not `+json`, and an absent body with no Content-Type is fine there [J].
YAML is also accepted, see owner decision 3.

**T10. Envelope Content-Type.** Its `consumes` list ends in `*/*` (`ingest/EnvelopeController.java:56`), so missing, empty and any valid
type work, but a malformed one (`garbage`) is 415 [J]. **A form Content-Type loses the body.** With `application/x-www-form-urlencoded`
(curl's default for `--data`) or `multipart/form-data`, reading `@RequestParam sentry_key` makes Tomcat consume the body as parameters.
The handler then sees zero bytes [J], so Outpost answers 400 "envelope header is not a JSON object" (inferred from
`ingest/EnvelopeParser.java:150-153`). A `sentry_key=` in that body counts as the key, over 2 MB is 413, and multipart without a boundary
is 500 [J]. The OTLP routes take no parameter and are not affected. See owner decision 2.

**T11. Accept.** A route that returns JSON answers `Accept: text/html`, `text/plain` or `text/event-stream` alone with **406**. The
envelope endpoint does it too [J], after its handler has run, so the envelope is queued all the same (inferred). `*/*`,
`application/json`, `application/*+json` and a missing header are fine [J]. `Accept: application/vnd.foo+json` is echoed as the response
type.

## Traps: values
**T12. Numbers in paths and queries.** Spring removes *all* whitespace, then reads hex if the text starts with `0x`, `0X` or `#`
([NumberUtils](https://github.com/spring-projects/spring-framework/blob/v7.1.0/spring-core/src/main/java/org/springframework/util/NumberUtils.java),
lines 218 to 230). So `+5`, `%205`, `1%202` (12), `010` (10), `0x10` (16), `%2310` (16), `-0x10` and Arabic digits all work; `1_0`, `1L`,
`1.0`, overflow and text give 400 [J]. `Double` accepts `1e3`, `1d`, `NaN` and `0x1p3` [J]. Write one `java_long` function; Rust's `parse`
covers only `+5` and `010`.

**T13. Empty values.** `n=` , `from=`, `flag=` and bare `n` mean absent. `q=` for a `String` stays `""`, but a parameter with a default
(`order=`) takes the default. A required `long` given empty is 400, a required `String` given empty is `""` [J].

**T14. Lists: the comma rule changes with the count.** `environment=a,b` is `[a, b]` with each part trimmed, but
`environment=a,b&environment=c` is `["a,b", "c"]`: only a parameter sent once is split. For `project` the second form is a 400. `project=`
is an empty list, `project=1,` is `[1, null]`, `environment=a,` is `["a", ""]` [J]. This decides `attr=key:a,b`
(`query/LogController.java:55`), so it is not a corner case.

**T15. Repeats of a single value.** `q=a&q=b` for a `String` gives `"a,b"`; for a `long` the first wins [J].

**T16. Booleans:** `true/on/yes/1` and `false/off/no/0` in any case, anything else 400 [J]
([source](https://github.com/spring-projects/spring-framework/blob/v7.1.0/spring-core/src/main/java/org/springframework/core/convert/support/StringToBooleanConverter.java)).
`live=true` is different: a mapping condition (`query/LogController.java:195`, `query/TuiController.java:120`), compared exactly with the
*first* value. `live=TRUE` and `live=false&live=true` serve the list [J].

**T17. `Instant` parameters** first try a `long` as **epoch milliseconds**, then RFC 1123 if the first character is a letter, then ISO
([InstantFormatter](https://github.com/spring-projects/spring-framework/blob/v7.1.0/spring-context/src/main/java/org/springframework/format/datetime/standard/InstantFormatter.java),
lines 42 to 56). ISO needs seconds and a zone: `2026-01-01`, `…T00:00Z`, `+02`, `+0200`, `,5` and ten fraction digits are 400; `+02:00`,
lower-case `t`/`z`, `T24:00:00Z`, `:05.Z` and second 60 (read as 59) are accepted [J]. jiff differs on six of these: it accepts a space,
missing seconds, `+02` and `,5`, and refuses `24:00` and `05.Z` [R]. Validate the shape before jiff. An unescaped `+02:00` becomes a space
and is 400 [J].

**T18. Query decoding.** `+` is a space, `;` is an ordinary character, invalid UTF-8 or `%zz` is 400, more than 1,000 parameters is 400
[J]. axum's `Query` keeps `%zz`, replaces bad UTF-8, and refuses repeats [R]. Parse the raw query yourself.

**T19. Malformed cursors are 500**, not 400, on the `/api/internal` lists: only `uptime/UptimeController.java:187` catches
`InvalidCursorException` (`query/KeysetPage.java:99-101`). See owner decision 1. Cursors hold `Instant`, `double` and UUID text
(`query/KeysetPage.java:21-37`); both servers must read each other's, or paging breaks once after a switch.

## Traps: JSON in
Jackson runs with Spring Boot's settings: unknown properties ignored, trailing tokens refused, scalar coercion on, SNAKE_CASE
(`application.yaml:7`). serde_json needs lenient helpers for `bool`, `i32`, `i64`, `String` and lists. All rows [J], serde [R].

**T20. Coercions into typed records** (`Boolean`, `Integer`, `Long`, `String`, `List<…>`):

| Input | Result | plain serde |
| --- | --- | --- |
| `"30"`, `" 30 "`, `"+7"` to integer | 30, 30, 7 | error |
| `30.0`, `30.9`, `3e1`, `-0.9` to integer | 30, 30, 30, 0 (truncated) | error |
| `""`, `" "`, `"null"` to integer or Boolean | null | error |
| `"30.0"`, `"3e1"`, `"0x10"`, `true`, overflow, `1e400` to integer | 400 | error |
| `"true"`, `"TRUE"`, `"True"`, `" true "`, `1`, `2`, `0` to Boolean | true ×6, false | error |
| `1.0`, `"yes"` to Boolean | 400 | error |
| `5`, `5.10`, `1e2`, `true` to String | `"5"`, `"5.10"`, `"1e2"`, `"true"` (source text kept) | error |
| `[]`, `{}` to String; a scalar or `""` to List | 400 | error |
| `[1,"2",3.7,null,""]` to `List<Long>` | `[1,2,3,null,null]` | error |

Keeping the source text of numbers needs `serde_json`'s `arbitrary_precision` or `RawValue`; `arbitrary_precision` rewrites `1E+5` to
`1e+5` [R], so use `RawValue` where a String field takes a number.

**T21. Status is 400 for every body error.** axum's `Json` uses 422 for a type mismatch [R].

**T22. Body shapes.** Missing, blank, `null`, `[]`, `"x"` or `5` for a record is 400. The `request == null` test in
`retention/DataRetentionController.java:40` is therefore dead. serde accepts `[true,5]` as a struct [R]; refuse it. Exceptions:
`@RequestBody(required = false)` at `artifacts/ReleaseCompatController.java:38` (`null` and absent both fine), and the agent API, which
reads bytes itself and has its own 400 text (`query/AgentApiController.java:58-79`).

**T23. Duplicate keys: last wins.** A derived serde struct refuses them [R]; `serde_json::Value` keeps the last [R].

**T24. Untyped bodies** (`Map<String, Object>`, `query/IssueController.java:227`, `query/TuiController.java:164`): no coercion, so
`"status": 1` fails the handler's own check. `Map<String, Boolean>` (`query/ProjectController.java:241`) coerces *every* value:
`{"x":"nope","is_active":true}` is 400 [J].

**T25. PATCH (ADR-0045).** Records cannot tell absent from null. Project rename treats both as "leave"
(`query/ProjectController.java:119-135`), and the Issue PATCH treats `"status": null` as absent (`query/IssueController.java:229-239`). So
`Option<T>` is right and a double `Option` would change behaviour. PATCH on a PUT route is 405 before the body is read [J].

**T26. Syntax and limits.** Refused like serde: comments, trailing commas, single quotes, `NaN`, `01`, `+1`, `.5`, raw control characters,
invalid UTF-8, trailing text. Accepted, unlike serde: a byte order mark, UTF-16, and a **lone surrogate** `"\ud800"`, which serde refuses
even in ingest payloads (`ingest/EnvelopeParser.java:95`) [J, R]. Limits: nesting 500, number length 1,000, name length 50,000, string
length 100,000,000
([StreamReadConstraints](https://github.com/FasterXML/jackson-core/blob/jackson-core-3.1.8/src/main/java/tools/jackson/core/StreamReadConstraints.java),
lines 43 to 75), all as 400 [J]. **serde_json stops at depth 128** [R], so telemetry nested 129 to 500 deep would be dropped. Enable
`unbounded_depth`, count depth yourself, and mind the stack, also when dropping a deep `Value`.

**T27. Numbers held as a tree** (`JsonNode`): integers of any size are exact, everything with a point or exponent becomes a `double` [J].
So `1.10` is `1.1`, `1E+5` is `100000.0`, `-0` is `0`, `1e400` is the string `"Infinity"`, and that text is what `asString()` returns and
what gets stored. serde_json without `arbitrary_precision` loses integers over 64 bits; with it, it keeps `1.10` and `1e400` [R].
Normalize: digits only stays text, otherwise `f64`, then T29's format.

**T28. `asString()`, `asInt()`, `asLong()` throw in Jackson 3** on an object, or a number out of range, unless given a default [J]. An
envelope header with `"event_id": {}` therefore reaches `ingest/EnvelopeController.java:184-185` and should be a 500 (inferred).
`asInt(0)` of `5.7` is 5, of `"5"` is 5, of `"5.7"` and `true` is 0 [J]. There are 33 no-default `asString()` calls in `pipeline/`,
`ingest/` and `query/`; each needs a look.

## Traps: JSON out
**T29. Doubles.** Java prints `1.0E7`, `1.0E-5`, `4.9E-324`; serde_json prints `10000000.0`, `0.00001`, `5e-324` [J, R]. As JSON numbers
these are equal. Inside *strings* they are not: attribute text, fingerprints, cursors (`query/KeysetPage.java:30-32`). Write
`java_double_to_string` (plain from 1e-3 to below 1e7, otherwise `d.dE±n`).

**T30. NaN and infinity** are written as the strings `"NaN"`, `"Infinity"` [J]; serde_json writes `null` [R].

**T31. Nulls are written**, always, for records and maps [J], so no `skip_serializing_if` by default. The exceptions are the MCP Tool
records with `@JsonInclude(NON_NULL)` (`query/TraceTool.java:19` and others) and `NON_EMPTY` at `query/ProjectListTool.java:20`.
`@JsonIgnore`: `uptime/UptimeStatusService.java:45,60`. `@JsonUnwrapped`: `query/TokenController.java:33` (serde `flatten`).

**T32. SNAKE_CASE renames record components, not map keys** [J]. `p95Ms` becomes `p95_ms`, `mcpUrl` `mcp_url`. The chunk-upload and
assemble answers are maps and stay camelCase (`artifacts/ChunkUploadController.java:39-48`, `artifacts/AssembleController.java:59-65`).
Enums use `@JsonValue` lower case (`health/HealthStatus.java:10`, `uptime/FailureKind.java:16`).

**T33. Instants** print 0, 3, 6 or 9 fraction digits [J]; jiff prints as few as possible, `.1Z` [R]. Allowed to differ in timestamps, but
not in cursor text compared by old clients.

## Traps: security
**T34. Rules, in order** (`auth/SecurityConfig.java:43-56`), on the decoded path, with "this path or below" matching:

| Path | Needs | Missing | Not allowed |
| --- | --- | --- | --- |
| `/api/internal/auth/login`, `…/auth/invitation[/redeem]`, `…/auth/reset[/redeem]`, `/api/internal/self-monitoring` | nothing | | |
| `/api/internal/**` | session | 401 | |
| `/api/0/**` | token, `artifacts:write` | 401 | 403 |
| `PATCH /api/tui/**` | `telemetry:read` and `issues:write` | 401 | 403 |
| `/mcp`, `/api/agent`, `/api/tui` and below | token, `telemetry:read` | 401 | 403; **401 on `/mcp`** |
| anything else | nothing | | |

- A **session** on a token surface counts as authenticated without the scope, so it gets 403 (401 with a challenge on `/mcp`), not a plain
  401 [J]. A token on `/api/internal/**` is ignored: 401 [J].
- The session is looked at first, and the token only if there is no session (`auth/SecurityConfig.java:131`).
- The rule runs before routing: an unknown path under `/api/internal/` is 401 signed out and 404 signed in [J].
- `/mcp-x` is the SPA, and `/mcp/zzz` with a valid token is the SPA too, with 200 [J].

**T35. `WWW-Authenticate`** exists only here (`auth/SecurityConfig.java:73-79,87-96`) [J]:
- `/api/tui/**` 401: `Bearer` (no token), `Bearer error="invalid_token"`, or that plus `, error_description="The access token expired"`.
- `/api/tui/**` 403 and `/mcp` 401 for a missing scope: `Bearer error="insufficient_scope", scope="telemetry:read"`, with `telemetry:read
  issues:write` for a PATCH on `/api/tui/**`.
- Not on `/api/0`, `/api/agent`, `/api/internal`, nor on `/mcp` without a valid token.

**T36. Bearer parsing differs by surface.** The filter wants the exact, case-sensitive prefix `Bearer `, then strips whitespace
(`auth/SecurityConfig.java:159-163`); a second `Authorization` header is ignored [J]. OTLP ingest ignores case and allows any whitespace
(`ingest/OtlpController.java:145-154`). A valid lookup also writes `last_used_at` (`auth/ApiTokenService.java:90-103`).

**T37. `@PreAuthorize` runs after the arguments are read.** For a member calling an admin route: malformed JSON 400, wrong Content-Type
415, and only then 403 [J]; a bad id should be 400 too (inferred). An admin check in middleware would answer 403 to all of them. The role
is `ROLE_` plus the cookie's role in upper case, so it is compared without case (`auth/SecurityConfig.java:192`). 403 here has no
challenge and Spring's default body. Routes: grep `@PreAuthorize`; five are class-wide.

**T38. Security headers.** On every response past the gate, including 401, 403, 404 and CORS answers [J]:

    X-Content-Type-Options: nosniff
    X-XSS-Protection: 0
    X-Frame-Options: DENY
    Cache-Control: no-cache, no-store, max-age=0, must-revalidate
    Pragma: no-cache
    Expires: 0

The last three are left out *together* if the response already has `Cache-Control`, `Expires` or `Pragma`, or is a 304
([source](https://github.com/spring-projects/spring-security/blob/7.2.0/web/src/main/java/org/springframework/security/web/header/writers/CacheControlHeadersWriter.java)):
static files therefore carry only the first three plus their own `Cache-Control` [J]. There is no `Strict-Transport-Security`: Spring adds
it to HTTPS requests only ([docs](https://docs.spring.io/spring-security/reference/servlet/exploits/headers.html)). The management port
sends them too [J].

**T39. Ingest CORS** (`auth/SecurityConfig.java:98-109`) covers `/api/{digits}` and below, **including `/api/0/**`**, and runs before
auth. Do not use tower-http's `CorsLayer`: the refusals differ. All [J]:
- Every response in that range has `Vary: Origin, Access-Control-Request-Method, Access-Control-Request-Headers`.
- With a foreign `Origin` and POST: `Access-Control-Allow-Origin: *` and `Access-Control-Expose-Headers: x-sentry-rate-limits,
  retry-after`, also on 404 and errors. `Origin: null` counts.
- With a foreign `Origin` and any method except POST or OPTIONS: **403**, body `Invalid CORS request`. This hits even an authenticated
  `GET /api/0/…/chunk-upload/`. An `Origin` equal to the request's own scheme, host and port is not CORS.
- Preflight (OPTIONS with `Origin` and `Access-Control-Request-Method`) for POST: 200, empty, also on unknown paths, with
  `Access-Control-Allow-Methods: POST,OPTIONS` and `Access-Control-Allow-Headers` listing only the *requested and allowed* names in the
  client's spelling. If names were requested and none is allowed, or the method is not POST or OPTIONS: 403.
- **A preflight anywhere else** (`/api/internal/**`) gets an empty 200 without CORS headers, before the session check [J].

**T40. SPA and static files** (`config/WebConfig.java:36-61`):
- `Cache-Control: max-age=31536000, immutable` for `/*.js` and `/*.css`, one segment only; `no-cache` for all else.
- A missing path without a dot anywhere, not starting with `api/`, `actuator/`, `healthz` or `readyz`, gets `index.html` with 200. So
  `/releases/1.0.0`, `/a.b/c` and `/healthzfoo` are 404, while `/api`, `/api/` and `/actuator` are the SPA [J].
- `/media/**` never works: Spring looks the file up without the `media/` prefix, so an existing file is 404 [J]. Today's bundle has no
  `media/` folder, so nobody notices. Serving it correctly is safe.
- `Referrer-Policy: no-referrer` on `/invite`, `/reset` and below (`config/WebConfig.java:29-32`).
- `Last-Modified`, no ETag, 304 for `If-Modified-Since`, 206 and 416 for ranges [J]. tower-http 0.7's `ServeDir` adds a strong ETag. An
  embedded bundle needs a build timestamp for `Last-Modified`.
- `GET /` with `Accept: application/json` alone is 406 [J]; `.md` is `application/octet-stream`. Not worth copying.

## Traps: passwords and sessions
**T41. Argon2.** `auth/UserService.java:41` is argon2id, v=19, m=16384, t=2, p=1, 16-byte salt, 32-byte hash
([source](https://github.com/spring-projects/spring-security/blob/7.2.0/crypto/src/main/java/org/springframework/security/crypto/argon2/Argon2PasswordEncoder.java)),
as `$argon2id$v=19$m=16384,t=2,p=1$<salt>$<hash>`, unpadded standard base64, 97 characters. The `argon2` crate verified a Java hash and
Java verified a crate hash, with a non-ASCII password [J, R]. **Its `Params::default()` is m=19456**, so set `Params::new(16384, 2, 1,
Some(32))`. Java reads the parameters from the hash, so even a wrong setting would verify. A malformed stored hash is "wrong password",
never a 500. Hash in `spawn_blocking` behind a semaphore: each needs 16 MiB, and Java's 200 threads
([max](https://github.com/spring-projects/spring-boot/blob/v4.2.0/module/spring-boot-tomcat/src/main/java/org/springframework/boot/tomcat/autoconfigure/TomcatServerProperties.java),
line 650) were the only bound. The minimum length counts code points (ADR-0020).

**T42. Session cookie** (`auth/SessionCookieService.java:83-105`): `b64url(email).b64url(role).expiry.b64url(HMAC-SHA256)`. The key is the
*hex-decoded* setting `session.signing-secret`; the MAC covers the first three parts as text. Written unpadded. Read leniently, all [J]:
- Correct `=` padding is accepted, wrong padding is not. Non-zero trailing bits are accepted, so use the `base64` crate with
  `DecodePaddingMode::Indifferent` and `with_decode_allow_trailing_bits(true)` (not run). The standard alphabet is refused.
- `split("\\.")` drops empty tails: `value..` is valid, `value.x` is not.
- The expiry allows a leading `+`, zeros and non-ASCII digits, and is valid *through* its own second.
- Invalid UTF-8 in the email becomes U+FFFD, not a failure.
- Only a signer of our own can produce most of these. Padding, trailing dots and the `<` comparison are enough.

**T43. Which cookie.** The first `outpost_session` wins, even if it is invalid and a second is valid. The name is case-sensitive, several
`Cookie` headers are joined, a quoted value fails, and a malformed neighbour cookie is skipped [J]. Do not use a strict parser that drops
the whole header.

**T44. `Set-Cookie`, exactly** [J]. There is no `Secure`, and signing out has no `Max-Age`:

    outpost_session=<value>; Expires=Tue, 05 Jan 2027 13:31:08 GMT; Max-Age=1209600; Path=/; HttpOnly; SameSite=Lax
    outpost_session=; Expires=Thu, 01 Jan 1970 00:00:10 GMT; Path=/; HttpOnly; SameSite=Lax

## Traps: bodies and streaming
**T45. Body limits.** axum's extractors stop at 2 MB ([docs](https://docs.rs/axum/0.8.9/axum/extract/struct.DefaultBodyLimit.html));
Spring's `@RequestBody` has no limit. Disable the default and set limits per route. Envelope limits and texts:
`ingest/EnvelopeSpool.java:59-65`.

**T46. Early answers.** Java discards up to 2 MiB of an unread body, so a client that is still sending sees the 413 or 404
([maxSwallowSize](https://tomcat.apache.org/tomcat-11.0-doc/config/http.html)). hyper closed after about 450 KB, with a broken pipe for a
1 MB upload that Java took whole [J, R]. SDKs may then report a network error and retry instead of dropping a 413. Drain up to 2 MiB
before answering.

**T47. Compressed requests.** Only `Content-Encoding: gzip`, any case, and only on ingest (`ingest/EnvelopeSpool.java:60`). `deflate`,
`br` and anything else are read as plain bytes and fail as malformed. JSON routes never decompress, so do not add tower-http's request
decompression.

**T48. gzip details.** Java reads concatenated members and ignores garbage after the last one [J]. flate2 has neither: `GzDecoder` stops
after the first member, and `MultiGzDecoder` fails on garbage [R]. Loop over members, and treat a bad *header* after a complete member as
the end. A truncated second member is an error in Java.

**T49. Response compression.** gzip only, for the types in `application.yaml:101`, from 1 KB or with unknown length, when
`Accept-Encoding` names `gzip` without `q=0`; `*` alone does not count [J]. `Vary: accept-encoding` is set on every response of such a
type and size, compressed or not. tower-http's `CompressionLayer` needs its `br`, `zstd` and `deflate` features off and an own predicate:
its default compresses any type except images, gRPC and SSE.

**T50. Live tail** (`pipeline/LogTail.java:61-71`): `Content-Type: text/event-stream`, never compressed, `:connected` at once so headers
go out, `data: {json}` per record, `:keepalive` every 25 s [J]. axum writes `: connected` with a space [R], which clients treat alike.
`Accept: application/json` does not stop it [J]. **Java sends from the ingest worker**, so a slow reader delays ingest
(`pipeline/LogTail.java:73-86`). Give each subscriber a bounded channel and drop it when full. Drop on first failed send.

**T51. Multipart** (`artifacts/ChunkUploadController.java:52`): a part over 9 MiB is 413 with an empty body [J], and so should a request
over 34 MiB be (the test client only saw a broken pipe). A `file` part without `filename` is a form field and is ignored; `filename=""`
counts and is refused by the sha1 check. `filename*` works. A body that is not multipart, is truncated, or has no boundary is **500** [J].
All `file` parts are handled before all `file_gzip` parts. **More than 50 parts is 413** (Tomcat's `maxPartCount`), although
`ChunkUploadController.java:42` advertises 64 per request. A part's headers over 512 bytes are 413 too. Java writes parts to disk; axum's
`Multipart` streams them, so do not collect 34 MiB per request in memory.

## Traps: connections and shutdown
**T52. The limit without a heap** (`config/OpenConnectionLimit.java:48-50`). Heap/16/16 KB has no meaning now. What must survive from
ADR-0063: a hard limit, up to 1,000 more waiting in the kernel, `Connection: close` once more than half is in use, 20 s for a silent
connection, 60 s keep-alive. In Rust: a semaphore taken *before* `accept`, `listen(1000)` through `socket2`, and a file-descriptor check
at start (a container's `ulimit -n` may now be the real limit; `accept` failing with EMFILE must back off, as `axum::serve` does). Memory
now sits in bodies and handlers rather than connection buffers: 200 threads also capped how many requests were parsed at once. Replace
that with a second semaphore around handlers, not around SSE streams.

**T53. Timeouts.** hyper's `header_read_timeout` also ends idle keep-alive connections [R], so one value cannot be both 20 s and 60 s.
Wrap the socket with an own first-byte deadline. hyper has no body timeout; Tomcat's 20 s applies to each read, so add it to body reads.
hyper keeps `Transfer-Encoding: chunked` with `Connection: close` [R], where Tomcat drops it (ADR-0063); that is an improvement.

**T54. Shutdown order** by lifecycle phase, each phase at most `OUTPOST_SHUTDOWN_PHASE_TIMEOUT` (30 s):
1. Default phase, together: live tail closes its streams, and schedulers, uptime, retention and notifications stop.
2. Web server: stop accepting (new connections are refused), close idle connections, finish running requests [J].
3. After 30 s cut what is left. A request still running got an empty reply [J].
4. Ingest workers drain for `OUTPOST_INGEST_SHUTDOWN_TIMEOUT` (25 s) (`ingest/IngestWorkers.java:29`, which is one below the web server's
   stop phase).
5. The database pool closes. The exit code was 143 [J].

The management port keeps answering through phase 2, with readiness `{"status":"OUT_OF_SERVICE"}` [J]. The Compose file allows 60 s.

**T55. Health and metrics.** `/healthz` and `/readyz` on the main port are GET, `{"status":"UP"}`, typed
`application/vnd.spring-boot.actuator.v3+json`; `/healthz/` is 404 [J]. They are not under the session rule. `readyz` also checks the
database (`application.yaml:91`) and answers 503. On the management port: `/actuator/health` (with `"groups":["liveness","readiness"]`),
`/actuator/health/{liveness,readiness}`, `/actuator/prometheus`, `/actuator/metrics`; `/healthz` is 404 there [J]. The documented probe is
`/actuator/health/liveness` (`site/src/content/docs/docs/reference/health-and-metrics.md:20`), so the path must stay. JVM metrics
disappear; `http_server_requests_seconds` and `hikaricp_connections` are documented there and need a decision.

## Decisions only the owner can make
1. **Copy bugs or fix them?** "Match exactly" includes: malformed cursor 500 (T19), 50 parts allowed while 64 are advertised (T51), a
   non-multipart upload 500, `event_id` as an object 500 (T28). *Suggestion: copy on day one, list them in a test file, then fix each with
   a changelog entry, so that a diff against Java stays clean.*
2. **The form-encoded envelope** (T10). Java loses the body and answers 400. Rust would accept it unless we break it on purpose.
   *Suggestion: accept it; nobody can depend on the 400.*
3. **YAML.** `jackson-dataformat-yaml` is in the jar though `build.gradle` never names it, and Spring now reads and writes `application/yaml` on JSON routes
   [J]. Nobody designed it. *Suggestion: drop it (415 and 406) and say so.*
4. **Accidental leniency in values:** hex ids, `from=1735689600` as milliseconds, Arabic digits. *Suggestion: keep hex and epoch (cheap,
   one function), drop non-ASCII digits.*
5. **406 on `Accept` mismatch** (T11). It costs a check on every route. *Suggestion: keep it on JSON routes, skip it for static files.*
6. **Tomcat-only refusals** (T1). An underscore in `Host` breaks a Compose service named `my_outpost` today. *Suggestion: be lenient on
   `Host` names, strict on the path rules, and accept 431 where Tomcat said 400.*
7. **The connection limit.** `SERVER_TOMCAT_MAX_CONNECTIONS` is a documented setting (`site/src/content/docs/docs/reference/limits.md:48`,
   not released yet) and is dropped with the Spring settings. It needs an `OUTPOST_` name, a default without a heap (a fixed 8,192, or a
   share of the cgroup memory limit) and a new ADR in place of 0063.
8. **A cap on JSON bodies** (T45). Java has none, which a server without a fixed heap should not copy. *Suggestion: 16 MiB, 413.*
9. **Slow live-tail readers** (T50): dropping them protects ingest but is new behaviour for the client.
10. **Metric names** (T55): keep the documented Micrometer names, or rename and update the docs.

## Not verified
- `/mcp` itself. Spring AI's transport has its own rules (session header, `Accept`, async dispatch, `auth/SecurityConfig.java:151`). Only
  the auth in front of it was tested. It needs its own study, and `rmcp` a comparison.
- Anything that needs Outpost's database: `/readyz` with the database down, the real envelope answers behind T10 and T28.
- The Sentry servlet filter (`selfmonitoring/`), which was not in the test app.
- The `base64` crate settings in T42, a slow client under T50, and behaviour under load. ADR-0063's numbers were not remeasured.
- Linux: everything ran on macOS, so accept-queue behaviour (T52) may differ.

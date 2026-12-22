# Porting ingest, pipeline, symbolication and artifacts to Rust

Read on `rust-port` at `7dbe2527`. Java paths are relative to `server/src/main/java/dev/outpost/`.

How claims are backed:

- **[J]** I ran it on JDK 25.0.2 with Jackson 3.1.8, protobuf-java 4.36.2 and Outpost's own classes, compiled from source (three `@Component` classes without their Spring annotation, `IngestMetrics` reduced to its `Signal` enum). I used a plain `new ObjectMapper()`, not Spring's bean.
- **[R]** I ran it on rustc 1.99.1 with the crate version named here.
- Otherwise a file:line or URL is given. The end lists what I could not verify.

## 1. Crate recommendations

| Job | Use | Why, and what not to use |
| --- | --- | --- |
| JSON tree | **Own parser and writer**, about 300 lines, with `ryu` (or `zmij`) for float digits | No crate I tried accepts and rejects what Jackson does (section 4). A 60-line prototype gave Jackson's result for lone surrogates, repeated keys, the number forms in F7, a byte order mark, trailing content and the 500-level limit |
| JSON for our own API and config | `serde_json` 1.0.157 | Not for telemetry |
| Message masking | Hand-written byte scanners plus `unicode-general-category` 1.1 | `\b` in Java has a rule no Rust regex has (F2) |
| Frame normalising | `regex` 1.13 with rewritten patterns | [No look-around](https://docs.rs/regex/latest/regex/); the lookaheads can be turned into captures (F5). `fancy-regex` is not needed |
| Hashes | `sha2`, `md-5`, `sha1` | |
| Name-based ids | `md-5` plus [`uuid::Builder::from_md5_bytes`](https://docs.rs/uuid/latest/uuid/struct.Builder.html) | `Uuid::new_v3` adds a namespace that Java's `nameUUIDFromBytes` does not |
| Gzip | `flate2` 1.1 with `zlib-rs`, plus our own loop over members | Neither `GzDecoder` nor `MultiGzDecoder` matches Java (E1) |
| OTLP protobuf | `prost` 0.14 with own structs, or `prost-build` on the vendored `.proto` files | `opentelemetry-proto` 0.33.1 also works for protobuf with only `gen-tonic-messages`, but its [serde support](https://github.com/open-telemetry/opentelemetry-rust/blob/main/opentelemetry-proto/src/proto.rs) is stricter than our JSON decoder |
| OTLP JSON | Port `OtlpJson.java` onto the own JSON tree | Its coercions are Jackson's (O2) |
| Source maps | **Port `SourceMapConsumer.java`** (198 lines) | `sourcemap` 9.3.2 gives different answers (S1). `symbolic-sourcemapcache` needs the [minified source](https://docs.rs/symbolic-sourcemapcache/latest/symbolic_sourcemapcache/struct.SourceMapCacheWriter.html) and returns scope names, so function names, and with them fingerprints, could change |
| Bundle zip | `zip` 9 with `default-features = false` and deflate only | The default features add bzip2, zstd, xz, lzma and AES |
| Queue | `crossbeam-channel` 0.5, bounded | Several workers take from it. [`tokio::sync::mpsc` has one consumer](https://docs.rs/tokio/latest/tokio/sync/index.html) |
| Map cache | `lru` behind a `Mutex` | See S4 for why the lock covers the load |
| Timestamps | Own parser and formatter for Java's `Instant` | F9, O4 |

Speed on one 18 KB error, one thread, Apple silicon, JIT warm. This is a rough guide, not a benchmark **[J][R]**:

| Step | Java | Rust |
| --- | --: | --: |
| Parse to a tree | 35 µs | own prototype 31, `serde_json` 57 to 67, `simd-json` 41, `sonic-rs` 11 |
| Write the tree | 23 µs | `serde_json` 15 |
| Write and gzip `raw` | 113 µs | gzip alone: level 6 50, level 1 21 (38% larger output) |

- **`serde_json::Value` parses slower than warm Jackson.** A straight swap would break the speed requirement on this step.
- **Java parses each payload twice** (controller `ingest/EnvelopeController.java:151`, worker `ingest/IngestWorkers.java:272`), and copies the tree at `pipeline/ErrorPipeline.java:33`. The first parse only needs validity, `event_id` and whether `items` is an array, so Rust can check it without building a tree. That is the easiest gain.
- Parsing is not the whole cost: at 12 to 18 million stored events, PostgreSQL index writes were the limit (`docs/performance/ingest-readiness-2026-12-20.md`, sections 1 and 5).

## 2. Fingerprinting

### Can Java's output be recorded?

Yes, **with no change to production code**. `Fingerprinter.fingerprint` and `normalizeMessage`, `FrameNormalizer.normalizeModule` and `normalizeFunction`, `Timestamps.parse` and `clamp`, `StreamedSpanPipeline.stableId`, `Symbolicator.normalizeSourcePath` and `OtlpJson` are all static and package-private. A recorder class in the same package can call them. I did this from `/tmp`; a million strings took about 13 seconds. `SourceMapConsumer`, `DebugId` and `EnvelopeParser` are public.

Title, culprit and user ident are private instance methods of `ErrorPipeline`. Record them through the public `new ErrorPipeline(mapper, symbolicator).process(item)`; the result is the public record `ProcessedEvent`. Events without JavaScript frames never reach the artifact repository.

The seam I propose is one small recorder class per package (`pipeline`, `ingest`, `symbolication`) under `server/src/test/java`. Each reads inputs and writes one JSON line per result.

### How well a port can match

I compared both ports with Java on 1,000,000 generated strings **[J][R]**:

| Port | Message | Module | Function |
| --- | --: | --: | --: |
| Patterns copied into `regex` (lookaheads as captures) | 106,063 wrong | 7,801 wrong | 1,130 wrong |
| Scanners and patterns as described below | 0 | 14 | 0 |

The 14 are strings with two lone surrogates that Java joins into one character when it removes the `$$Lambda$` between them. I would accept that difference.

### Traps

Escapes are Java style. "Wrong" is what the obvious port gives.

**F1. `\d` is ASCII in Java, Unicode in Rust.** `Fingerprinter.java:75`, `FrameNormalizer.java:21,22,34,35`. Use `[0-9]`.
Input `\u0663\u0664 items` stays unchanged. Wrong: `<num> items`.

**F2. `\b` is ASCII, but a combining mark after a letter or digit counts as a word character.** `Fingerprinter.java:73-74`; [JDK `Bound.check` and `hasBaseCharacter`](https://github.com/openjdk/jdk/blob/jdk-25-ga/src/java.base/share/classes/java/util/regex/Pattern.java#L5560-L5613), ASCII since [JDK 19](https://bugs.openjdk.org/browse/JDK-8264160). Neither `\b` nor `(?-u:\b)` in Rust does this.

| Input | Java | Catches |
| --- | --- | --- |
| `deadbeef\u00e9` | `<hex>\u00e9` | Unicode `\b` |
| `deadbeef\u0301` | unchanged | ASCII `\b` |
| `-\u0301deadbeef` | `-\u0301<hex>` | treating every mark as a word character |
| `A\ud802\ude01deadbeef` | `A\ud802\ude01<hex>` | a mark outside the BMP is not seen to the left |
| `deadbeef\ud802\ude01` | unchanged | but it is seen to the right |
| `\ud835\udc00\u0301deadbeef` | mark kept, then `<hex>` | a base letter outside the BMP does not count |

**F3. The four message rules run in order, each on the previous result.** `Fingerprinter.java:71-75`.
`12345678` gives `<hex>`, `1234567` gives `<num>`, `0X1F` gives `<num>X<num>F`, `x0xdeadbeef` gives `x<num>xdeadbeef`, and `aaaa550e8400-e29b-41d4-a716-4466554400001` gives `aaaa<uuid><num>`.

**F4. `$` also matches before one final line break.** `FrameNormalizer.java:11,24`; [JDK docs](https://docs.oracle.com/en/java/javase/25/docs/api/java.base/java/util/regex/Pattern.html). The break may be `\n`, `\r\n`, `\r`, `\u0085`, `\u2028` or `\u2029`.
`chunk-abcdef12.js\n` gives `chunk.js\n`; with `\n\n` it is unchanged. Wrong: the first is unchanged too, because Rust's `$` is the very end.

**F5. Lookaheads.** `FrameNormalizer.java:7-11,24`. Capture `(\.m?js` + optional line break`)\z` and put it back. Expand the eight-character rule into alternatives: an uppercase letter anywhere, a leading dash, or a trailing dash. The existing `FrameNormalizerTest` cases cover it. Add `chunk.vendor.js`, which gives `chunk.js`, and `chunk.main.js`, which is kept.

**F6. Replacement text.** `FrameNormalizer.java:22`. In Rust, `$Proxy` in a replacement names a capture group and yields nothing. Write `$$Proxy`. Input `com.sun.proxy.$Proxy12` gives `com.sun.proxy.$Proxy`.

**F7. Numbers become text the way `Double.toString` writes them.** Reached through `asString()` at `Fingerprinter.java:22,48,59,62` and `EventFields.java:14,17,24,27`. A plain decimal form is used from 0.001 up to 10,000,000, otherwise `d.dddE±n`.

| JSON | Java text | Rust `{}` |
| --- | --- | --- |
| `1e7` | `1.0E7` | `10000000` |
| `1.10` | `1.1` | `1.1` |
| `100000.0` | `100000.0` | `100000` |
| `0.0001` | `1.0E-4` | `0.0001` |
| `5e-324` | `4.9E-324` | `0.000…5` |
| `1e400` | `Infinity` | `inf` |
| `-0` | `0` | `-0` once parsed as a float |
| `12345678901234567890123` | the same digits | `12345678901234568000000` |

`message: 5.0e9` therefore masks to `<num>.<num>E<num>`. Take the digits from `ryu` or `zmij`: both matched Java on 999,877 doubles. The standard library's `{:e}` differed on 158, because it breaks ties differently: `1928934151106416.25` gives `…162E15` in Java and `…163E15` in Rust. Java also wants [two digits at least](https://docs.oracle.com/en/java/javase/25/docs/api/java.base/java/lang/Double.html), which gives `4.9E-324`.

**F8. Coercions of odd JSON.** All verified **[J]**. The first 12 hex digits of the fingerprint are given so that they can become tests.

| Event | Java | Prefix |
| --- | --- | --- |
| `{}`, `{"message":null}`, `{"message":[1]}`, `{"fingerprint":[]}`, `{"fingerprint":"x"}`, `{"exception":[]}` | all the same: parts `message`, `""` | `b58d3a8f292c` |
| `{"message":{"formatted":"","message":"m"}}` | empty `formatted` wins | `b58d3a8f292c` |
| `{"logentry":{"formatted":null,"message":"m"},"message":"z"}` | uses `m` | `c76a917b782f` |
| `{"fingerprint":[null]}` and `[""]` | null is empty text | `e3b0c44298fc` |
| `{"fingerprint":["a\u0000b"]}` and `["a","b"]` | equal, because parts are joined with NUL | `59b271ae1bbc` |
| `{"fingerprint":["{{  default }}"]}` | two spaces: not the default marker | `2b2acf52c7ca` |
| `{"exception":[null]}` and `[{"type":{}}]` | type is empty | `f7cf39ee72f4` |
| frame `{"module":"","filename":"a.js","function":"f"}` | empty module wins over the filename | `2f01e05e3569` |
| the same with `"module":null` | uses the filename | `f5c95eb2fe55` |
| `in_app` of `1` or `"true"` | in-app | `54b9051232e2` |
| `in_app` of `1.0` or `"True"` | not in-app | `adf28dc4a3c1` |
| `fingerprint:[{}]`, `logentry.formatted:{}`, frame `module:{}` | throws, so the **event is dropped** (`Processing.java:44`) | none |

The `in_app` rows use type `A` and frames `[{"module":"a","in_app":…},{"module":"b"}]`; the module rows use type `A` and that one frame.

**F9. Timestamps are half of the dedupe key.** `Timestamps.java:18-45`, `EventStore.java:34,242`. A different reading stores a redelivered event twice.

- Accepted **[J]**: lowercase `t` and `z`, `2026-01-02T03:04Z`, `+02`, `+02:00:30`, `05.Z`, `T24:00:00Z` (next day), `23:59:60Z` (read as `:59`).
- Not accepted, so received-at is used: `+0200`, no offset, a space for `T`, ten fraction digits, `03:04:60Z`, a comma, a number in quotes.
- JSON numbers are doubles rounded to milliseconds: `1767323045.1234567` gives `.123`.
- An object throws and the event is dropped.

**F10. Hash input.** `Fingerprinter.java:81` encodes UTF-8, and Java writes a lone surrogate as `?`. `{"fingerprint":["\ud800"]}` and `["?"]` have the same hash, `8a8de823d5ed`. Mapping lone surrogates to `?` while parsing gives the same fingerprint except for the join case above.

**F11. Order.** Frames of every exception are joined in document order (`Fingerprinter.java:51-56`), and "any in-app frame" is decided over the whole chain. The type comes from the last exception only. Test: two exceptions, with the only in-app frame in the first.

**F12. Fingerprints use the frames after symbolication** (`ErrorPipeline.java:34,51`). Every trap in section 6 can therefore split Issues.

### Beside the fingerprint: title, culprit, user, ids

**F13. The title is cut at 120 UTF-16 units** (`ErrorPipeline.java:71-75`). With 119 `a` and then an emoji, Java keeps half the emoji, which reaches PostgreSQL as `?` (pgjdbc uses [`String.getBytes`](https://github.com/pgjdbc/pgjdbc/blob/REL42.7.14/pgjdbc/src/main/java/org/postgresql/core/Encoding.java#L221)). The result is 119 `a`, `?`, `…`.

**F14. `String.lines()` also splits at a lone `\r`**; Rust's `lines()` does not. `a\rb` gives `a`.

**F15. `isBlank` and `strip` use Java's whitespace.** Compared over all code points **[J][R]**: Java counts U+001C to U+001F, Rust does not. Rust counts U+0085, U+00A0, U+2007 and U+202F, Java does not. An environment of `"\u00a0"` is kept by Java and must not become `production`. Used at `ErrorPipeline.java:38,63,65,102`, `Releases.java:9`, `Attributes.java:26`, `StreamedSpanPipeline.java:104`, `TransactionPipeline.java:108`, `DebugId.java:11`.

**F16. Lowercasing** (`OtlpLogs.java:69`, `Symbolicator.java:189`, `DebugId.java:11`) agrees except for 28 characters newer than Java's Unicode version. No action needed.

**F17. Event ids** (`ErrorPipeline.java:130-143`). All dashes are removed, then 32 UTF-16 units are read as hex. A leading `+` in either half is accepted, and so are full-width digits. Anything else gets a **random** id. Do not use `Uuid::parse_str`, which accepts other forms.

**F18. Streamed span ids** (`StreamedSpanPipeline.java:99`) are MD5 of `project:trace:span` with no namespace. Project 7, trace `t`, span `s` gives `e17d7ca9-48bb-34fb-bf96-dfcf69b204e6`.

**F19. User ident** (`ErrorPipeline.java:105-112`) follows F7: a user id of `1e7` is the text `1.0E7`, and users affected are counted by its MD5 (`IssueAggregates.java:72`).

## 3. Envelopes

Only gzip is supported: `EnvelopeSpool.java:60` compares the whole `Content-Encoding` header with `gzip`, ignoring case. With `br`, `zstd`, `deflate`, `x-gzip` or `gzip, identity`, the body is read as plain text and normally ends in a 400. Do not add a decompression middleware: it would change this and bypass the spool.

**E1. Gzip members and trailing bytes** **[J][R]**; [JDK `readTrailer`](https://github.com/openjdk/jdk/blob/jdk-25-ga/src/java.base/share/classes/java/util/zip/GZIPInputStream.java#L245-L272).

| Body | Java | `GzDecoder` | `MultiGzDecoder` |
| --- | --- | --- | --- |
| Two members | both | **first only, no error** | both |
| Member, then garbage or zeros | accepted | accepted | error |
| Second member cut inside its header | accepted | accepted | error |
| Second member cut later | error, 400 | accepted | error |
| Wrong checksum, truncated | error, 400 | error | error |

With `GzDecoder`, an envelope whose items are in a second member would answer 200 and store nothing. Loop over members, and treat a bad header after the first member as the end.

**E2. Limits** (`EnvelopeSpool.java:59-90`, `EnvelopeParser.java:22`).

- Wire: 4 MiB, checked from `Content-Length` first and while copying. Uncompressed bodies use the smaller of the two limits. The error names the limit.
- Decompressed: 20 MiB, counted while reading.
- Header lines and newline-framed items: 1 MiB each, 413 above. A line of exactly 1 MiB passes.
- An item with a `length` above 1 MiB is a 413, except an attachment, which is skipped. An attachment **without** `length` above 1 MiB is still a 413.

**E3. Framing** (`EnvelopeParser.java:32-79`). All **[J]**.

| Input | Java |
| --- | --- |
| Empty body, or `[]` as header | 400 |
| Empty lines between items | skipped |
| A line holding only `\r` | 400. But `\r\n` at the end of JSON lines is fine |
| `length` of `null`, `2.0`, `"2"`, `-1` or above 2^63-1 | 400 |
| `length` given twice | the last one counts |
| No newline after a payload with `length` | accepted, the next header follows directly |
| Item header with nothing after it | an empty item, not an error |
| `length` longer than the body | 400 |
| Payload is not JSON, or not an object | skipped, the envelope is still accepted |
| `"type":{}` | throws a Jackson exception that `EnvelopeController` does not handle, so I expect a 500 |

The whole body is validated before the 200, so one bad item header rejects the envelope.

**E4. Attachments are collected in a first pass** (`IngestWorkers.java:254-269`), so one that follows its event still belongs to it. Every event in the envelope gets a Base64 copy of all of them. Test: an attachment after the event.

**E5. The key in the envelope's DSN** (`IngestAuthenticator.java:50-60`) goes through `java.net.URI` **[J]**: `https://key@my_host/1` has no key because of the underscore, `https://k%41y@host/1` has `kAy`, and a space means no key. The `url` crate follows other rules. The key regex at line 23 must use ASCII `\s`.

**E6. Spool.** Files are `envelope-*.spool` in a 0700 directory with mode 0600. The file is registered as live after it is created, so the reaper must keep both of its conditions (ADR-0021). If Rust uses the same directory after a switch, its reaper removes Java's leftovers, and the reverse. That is harmless.

## 4. JSON trees

Behaviour of the crates on what Jackson accepts **[J][R]**. `serde_json` is shown with default features.

| Input | Jackson 3.1.8 | serde_json | simd-json 0.19 | sonic-rs 0.5 | jiter 0.21 |
| --- | --- | --- | --- | --- | --- |
| `"x\ud800y"` | accepted | error | error | error (has a lossy mode) | error |
| `1e400` | `Infinity` | error | error | error | infinity |
| 23-digit integer | exact | rounded | error | rounded | exact |
| Key given twice | last | last | **first**, keeps both | **first**, keeps both | keeps both |
| 129 to 500 levels | accepted | error | accepted | error | error at 500 |
| `-0` | `0` | `-0.0` | `0` | `0.0` | `0` |
| Leading byte order mark | accepted | error | error | error | error |

**J1. Lone surrogates must be accepted.** They can arise when an SDK cuts JavaScript text in the middle of an emoji. Rejecting them loses events that Java stores. In Java the text columns and `data` end up with `?`; `raw` keeps the `\uD800` escape. For a log batch, `COPY` sends the escape, which [`jsonb` rejects](https://www.postgresql.org/docs/17/datatype-json.html), and the row-by-row retry then stores `?`. In Rust, write `?` at once. In an object **key**, Jackson rejects them, so the item is unreadable.

**J2. Numbers.** Store what Java stores: integers exactly, and everything with a fraction or exponent as a double in `Double.toString` form.

- `arbitrary_precision` is wrong for this. It keeps `1.10` and `0.1234567890123456789`, where Java stores `1.1` and `0.12345678901234568`.
- Without it, integers above 2^64 are rounded.
- `serde_json` without `float_roundtrip` reads some doubles wrongly: 105,612 of a million random values between 0 and 1, for example `0.19844004278856286`. With the feature there were none.
- The exponent form matters for text. PostgreSQL [reduces the scale by the exponent](https://github.com/postgres/postgres/blob/REL_17_STABLE/src/backend/utils/adt/numeric.c#L7201) and [keeps trailing zeros](https://www.postgresql.org/docs/17/datatype-json.html), so by that code `1.0E10` is stored as `10000000000` and `10000000000.0` as `10000000000.0`. They are equal in `jsonb`, but `->>` prints them differently.
- `1e400` becomes the JSON **string** `"Infinity"`.
- An integer of more than 1,000 digits makes the item unreadable.

**J3. `preserve_order` does not matter for `jsonb`**, which [does not keep key order](https://www.postgresql.org/docs/17/datatype-json.html). It does matter for a log body built from an OTLP map: `OtlpLogs.java:81` stores that JSON as text, in the sender's order. The same text needs Jackson's escapes: `\u001F` in uppercase, where `serde_json` writes `\u001f`, and `1.0E7` for a double.

**J4. Depth.** The limit is [500](https://github.com/FasterXML/jackson-core/blob/3.1/src/main/java/tools/jackson/core/StreamReadConstraints.java#L43-L75), and 501 makes the item unreadable. Recursion in Rust needs a worker stack sized for 500 levels, also when a tree is dropped or written. Names are limited to 50,000 characters.

**J5. Missing, null and wrong types** **[J]**.

| Call | Missing | `null` | Object or array | Text |
| --- | --- | --- | --- | --- |
| `asString()` | `""` | `""` | throws | itself |
| `asString("D")` | `D` | `D` | `D` | itself |
| `asInt(-1)` | -1 | -1 | -1 | `"12"` gives 12, `" 12 "` and `"1.5"` give -1 |
| `asBoolean(false)` | false | false | false | only exactly `"true"` |

`asInt(-1)` of `9.7` is 9 and of `3000000000` is -1. `has("x")` is true for a null value; `hasNonNull` is not. So a streamed span with `"op":null` does not fall back to `sentry.op` (`StreamedSpanPipeline.java:84`). Give the Rust tree methods with these names and rules, and port call by call.

**J6. NUL.** `\u0000` is valid JSON for Jackson, but `jsonb` and `text` reject it. The batch fails, is retried row by row, and only that row is dropped (`PoisonIsolation.java`). Rust may drop the row before sending it, which avoids the slow retry. It must count it as dropped at the store stage.

**J7. Bytes that are not UTF-8.** Jackson accepts UTF-16 and UTF-32 bodies and overlong forms such as `C0 80` **[J]**. It rejects `ED A0 80` and `FF`. No SDK should send these. I would reject all of them.

**J8. Trailing content** after the value makes an item unreadable in both. An empty payload is a missing node, not an error.

**J9. Key order for locks** (`TelemetryOrigins.java:60-64`, `AttributeKeyCatalog.java:37`) compares UTF-16 units in Java and bytes in Rust. It only has to be the same in all workers of one process, so byte order is fine if Java and Rust never run together.

**J10. `raw` must stay readable for Java.** It is gzip of the event's JSON (`ErrorPipeline.java:145`), and re-symbolication parses it again (`ResymbolicationJob.java:110`). The bytes may differ, the values may not.

## 5. OTLP

**O1. Protobuf matches.** `prost` and protobuf-java accept and reject the same nesting: 48 arrays inside a log body pass and 49 fail in both. Both reject invalid UTF-8 in strings **[J][R]**.

**O2. The JSON decoder is more lenient than the spec**, and must stay so **[J]**. The [spec](https://github.com/open-telemetry/opentelemetry-proto/blob/main/docs/specification.md#json-protobuf-encoding) wants integers for enums.

| JSON | Java |
| --- | --- |
| `"severityNumber":"9"` | 9 |
| `"severityNumber":"SEVERITY_NUMBER_ERROR"` | 0, no level |
| `"kind":"SPAN_KIND_SERVER"` | server |
| `"kind":"2"` | whole request malformed |
| `"kind":99` | no op |
| `"status":{"code":"STATUS_CODE_ERROR"}` | `unset` |
| `"traceId":"ABCDEF"` | `abcdef`; any even length is accepted |
| `"traceId":"abc"` | whole request malformed |
| `"parentSpanId":"0000000000000000"` | a parent, so the span is no transaction |
| `"intValue":5.9` / `"5.9"` | 5 / malformed |
| `"stringValue":null` | empty text |
| `"resource_logs":[…]` | ignored |
| `"attributes":{}` | malformed |

**O3. Text to number and Base64** **[J][R]**. `Double.parseDouble` takes `" 1.5 "`, `1.5d` and `0x1p3`, and rejects `inf` and `nan`; Rust does the opposite in each case. `Long.parseLong` takes `\u0665`. Java's Base64 takes `QQ` and `QR==`; the `base64` crate's `STANDARD` engine rejects both, so configure padding as optional and allow trailing bits. NaN and the infinities are stored as the strings `NaN`, `Infinity` and `-Infinity`.

**O4. Times** (`OtlpLogs.java:64`, `OtlpSpans.java:131`). The unsigned value is read as signed. `9223372036854775808` on a span event is stored as `1677-09-21T00:12:43.145224192Z`. An `Instant` prints 0, 3, 6 or 9 fraction digits: `.100Z`, `.123400Z`. Span event times go into the stored JSON as this text. As a JSON **number**, a value above 2^63-1 is malformed; as text it is accepted.

**O5. Partial success is never sent.** A valid request gets 200 with an empty protobuf body or `{}` (`OtlpController.java:125-127`), before the worker decodes it. A body that fails later is counted as malformed (ADR-0046). Errors are a `Status` with only field 2 set, or `{"message": …}`. The project key is checked before the content type and the body.

**O6. Attribute precedence.** Resource, scope, record, with the last value winning but the first position kept.

**O7. The whole request is decoded in memory**, up to 20 MiB of body per worker. `prost` over a borrowed buffer copies less, but nothing streams it.

## 6. Source maps and bundles

**S1. The `sourcemap` crate differs** **[J][R]**; [types.rs](https://docs.rs/crate/sourcemap/9.3.2/source/src/types.rs), [utils.rs](https://docs.rs/crate/sourcemap/9.3.2/source/src/utils.rs). Mappings are in quotes.

| Case | Java | Crate |
| --- | --- | --- |
| Two segments at one position, `"AAAA,ACAA"` at 0:0 | the last (`b.js`) | the first (`a.js`) |
| `sourceRoot` `src` with source `/abs/a.js` | `src//abs/a.js` | `/abs/a.js` |
| Segment with 2 or 3 fields | unmapped | whole map rejected |
| Source index out of range, `"AAAA,CCAA"` | fails only if that position is hit | whole map rejected |
| Index map inside an index map | not found | resolved |
| `null` source | event dropped | empty name |

They agree on unsorted segments, a lookup on a line without mappings (it returns the last mapping of an earlier line), index map offsets and one-field segments.

**S2. Rules to keep** (`SourceMapConsumer.java`). Stable sort by line and column (line 67). Last segment at or before the position (36-57). The column offset only on a section's first line (134). Integers wrap, and a shift uses its low five bits (159), so use `wrapping_shl` and wrapping addition.

**S3. Columns need no conversion.** Browsers and source maps both count UTF-16 units, and Java never slices the minified file. Lines and columns are 1-based in frames and 0-based in the map (`Symbolicator.java:69`).

**S4. The cache** (`ArtifactRepository.java:42-88`) holds 16 entries by debug id and 16 by release and file, misses included. The lock is held while loading, so a miss read before a bundle commits cannot be cached after the cache was cleared. Keep that, or use a generation counter. The limit counts maps, not bytes: 32 large maps can exceed any memory target.

**S5. A bad map drops the event.** A truncated VLQ, a sixth field, a bad character or a `null` source throws out of `symbolicate`, and `Processing` drops the event **[J]**. So does a frame that is not an object (`Symbolicator.java:55`). See the owner decisions.

**S6. Small rules that change filenames.** `normalizeSourcePath` drops everything up to the first `/` after `://`, then leading `./` and `../` (`Symbolicator.java:165-177`). Context lines split at `\n` only, and one `\r` is removed. `in_app` counts as excluded only when it is a real `false`.

**S7. Zip reading.** Java reads entries in stream order from local headers (`ArtifactBundleService.java:212-231`), skipping an 8-byte `SYSB` prefix. [`ZipArchive`](https://docs.rs/zip/latest/zip/read/struct.ZipArchive.html) uses the central directory and ignores local headers. For bundles from `sentry-cli` this should not matter. It would for a zip with extra or duplicate local entries. Java also rejects stored entries with a data descriptor.

**S8. Bundle limits.** 8 MiB per chunk, 256 MiB per file, and **no limit on the total** (`ArtifactBundleService.java:28,212`). Java holds the chunks, the joined bundle and every unzipped file at once. In Rust, join the chunks into a temporary file and handle one entry at a time.

**S9. A Java bug.** Staged chunks are kept in a map by SHA-1 (`ArtifactBundleService.java:81-95`), so a bundle that contains the same chunk twice fails its checksum. Rust should fix it.

## 7. Memory limits

Java gives held telemetry a sixteenth of the heap, shared by the workers (`BatchLimits.java:5,14`), and the heap is [25% of the container's memory](https://docs.oracle.com/en/java/javase/25/docs/specs/man/java.html) by default. So the share is **1/64 of the memory limit**: 8 MB in total at 512 MB. Open connections use the same base (ADR-0063, `config/OpenConnectionLimit.java:28`).

Recommendation:

- **Base:** an explicit setting, else the cgroup v2 [`memory.max`](https://docs.kernel.org/admin-guide/cgroup-v2.html), else the v1 limit, else physical memory. Log the value and its source at startup.
- **Share:** keep 1/64 for held telemetry, so that batches start out the same size as today. Raise it only after measuring.
- **Count real bytes.** `HeapSize` estimates Jackson objects. In Rust, turn each row into its final JSON text and count its length plus its `raw`. Text is about a third of a tree (ADR-0021). Log attributes are also read by the live tail and the key catalog, so collect the scalar keys before dropping the tree.
- **Add byte limits where Java has none:** the source map cache (S4) and unzipped bundles (S8).
- **Running out of memory:** Java exits on `OutOfMemoryError` (`Dockerfile`, `ENTRYPOINT`). In Rust the kernel kills the process. Both lose the queue, which ADR-0002 allows.

## 8. Threads

| Part | Keep exactly | Free to change |
| --- | --- | --- |
| Queue | `offer` never blocks; full means 429 with `Retry-After: 30` and `X-Sentry-Rate-Limits: 30:all:organization` for envelopes, only `Retry-After` for OTLP | Channel type |
| Outstanding count | Raised before the offer, lowered on release, so it includes envelopes being worked on | |
| Workers | Two by default. Up to 500 envelopes per drain, 5,000 rows or the memory share per store | Threads or tasks. I would use OS threads, because the work is mostly CPU |
| Flush | Errors, logs, transactions, spans, then release the spool files of digested envelopes. Never release the envelope being read (`IngestWorkers.java:183,240`) | |
| Slices | Item arrays are cut to the remaining rows; after a failed slice the rest of the item is dropped (`Processing.java:99`) | |
| Large transactions | First 4,999 spans stay with the transaction, the rest go out as spans (`Transactions.java:68`) | |
| Poison isolation | Whole batch, then one row at a time in its own transaction. Errors are grouped by project first | Dropping NUL rows early (J6) |
| Drain on shutdown | Stop accepting, then drain up to 25 s, report what is left, delete its files. A worker leaves only when the queue is empty (`IngestWorkers.java:109`) | How it is signalled |
| Watchdog | Every 15 s; stalled after 60 s without a release while envelopes are outstanding. Feeds the health page | |
| Worker death | Java does not restart a worker that died from an `Error`, and reports it | Restarting it would be better |

**T1. Advisory locks.** Keep the keys, forms and transaction scope.

- Partitions: `pg_advisory_xact_lock(727572057)`, one 64-bit argument (`db/PartitionManager.java`).
- Events and Issues: `pg_advisory_xact_lock(727572058, hash)`, two 32-bit arguments (`EventIssueLock.java:9-31`). The hash is `(id ^ (id >>> 32))` cut to 32 bits: 3,000,000,000 gives -1294967296 and 5,000,000,000 gives 705032705.

**T2. Order inside the event transaction:** event lock, dedupe, drop check, hold projects, environments, releases, first seen, Issues, users, events (`EventStore.java:185-200`, `TelemetryOrigins.java:72-84`). Partitions are created before it, in their own transaction. Notifications, live tail and the key catalog follow the commit.

**T3. Exceptions become panics.** Java survives null pointers, bad casts and bad indexes for one item because it catches `RuntimeException` (`Processing.java:44`). Use `Result` everywhere, and also `catch_unwind` around each item and each drain. This rules out `panic = "abort"`.

**T4. A slow live-tail client blocks ingest in Java** (`LogTail.java:73-87`, sending inside the worker). Use a bounded channel per subscriber and drop the slow ones.

## 9. Decisions for the owner

1. **Events that Java drops because of odd input** (F8 last row, S5): keep dropping them, or store them? Storing them cannot split existing Issues, but creates ones that Java would not have. I recommend storing an event with an unreadable source map unsymbolicated, and keeping the other drops until the switch is final.
2. **Lone surrogates in `raw`:** `?` there too (recommended, simpler), or keep Java's `\uD800`? The latter needs strings that are not Rust `String`s.
3. **Bodies in UTF-16, UTF-32 or overlong UTF-8:** stop accepting them (recommended)?
4. **Memory base:** is 1/64 of the container limit right, and what should the setting be called? Operators who set `-Xmx` or `MaxRAMPercentage` today need an equivalent.
5. **Limits that Java lacks:** a total for unzipped bundles and a byte limit for the source map cache. Which values?
6. **Gzip level for `raw`:** 6 as in Java (recommended), or 1 for less than half the CPU time and 38% more bytes?
7. **Never run Java and Rust at the same time?** The database locks would allow it. The queue, key cache and refusal of a Project being deleted are per process. I recommend stop, then start.
8. **The recorders:** may test-only classes be added under `server/src/test`?

## 10. Not verified

- PostgreSQL behaviour comes from its documentation and source. I started no server, so J2's two texts and J1's `COPY` retry were not observed.
- I did not test Spring's own `JsonMapper` bean, a real `sentry-cli` bundle, or the `zip` and `url` crates.
- `jiff` and `chrono` were not compared with `Instant.parse`; that is why F9 asks for an own parser.
- The title result in F13 was checked in two parts (Java's cut and its UTF-8 encoding), not through JDBC.
- Whole events were not compared between Java and a Rust port, only the parts named above. The prototype parser was not fuzzed.
- The timings are from one machine and one payload. Whether Rust ingest is faster overall has to be measured with `server/scripts/ingest-readiness`.

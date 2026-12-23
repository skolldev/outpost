# MCP Tool definitions are byte-capped, and a description holds only what an agent needs before the call

Every byte of `tools/list` is loaded into every agent session that connects to the [[MCP Surface]], whether or not a [[Tool]] is used, and it competes with the agent's task for attention. Measured through a real MCP client on 2026-12-15, the twelve Tools cost 35,259 bytes (about 10,000 tokens). 42% was generated output schemas. Description text was 12.8 KB, and only about half of it helped an agent choose a Tool or fill an input. The rest was result-field lists, error conditions, internals, pointers to other Tools' descriptions, and sentences restating the schema. Every result was also sent twice, as text and as identical structured content. The size had grown one justified sentence at a time, because each change added whatever made its own Tool's contract complete. A brevity rule without a failing gate loses to every such sentence, so this ADR sets caps that fail the build and moves explanation out of descriptions and into results and errors.

## Decisions

- **Four byte caps, enforced by a failing test.** `McpSurfaceCapsTest` connects with the MCP Java SDK's own `McpSyncClient` over streamable HTTP. It reads the caps from the table below, so raising one means amending this ADR in the same diff.
  - It also reads `GET /api/agent`, which serves the same text.
  - Each Tool is called at its widest settings against `GuardDataset`, and every response must fit the response cap. A result field that no measured response fills in fails the test, so no response is measured with fields missing. `matched_at_least` is exempt where `matched` was filled in, because it takes that field's place.
  - When it fails, the message names the size, the cap and the largest Tools, and says to cut a sentence or move a fact into a result, caveat or error, not to raise the cap.

  Bytes are counted as compact UTF-8 JSON, because tokens depend on the tokenizer.

  | measured | cap (bytes) |
  |---|---|
  | tools/list result | 12288 |
  | one Tool definition | 1400 |
  | instructions | 1024 |
  | one Tool response | 20000 |

  The approved wording measured 11,903 B for `tools/list`, 1,395 B for its largest Tool and 688 B for `instructions`. The First seen sentence on `list_projects` (ADR-0060) later added 114 B to `tools/list`. The response cap is about half the 10,000-token size at which Claude Code warns.

  `ApprovedMcpSurfaceTest` compares the live `instructions` and `tools/list` result with `server/src/test/resources/approved-mcp-surface.json`, so a wording change shows up in review as a diff of exactly what agents receive.

- **A description holds three kinds of sentence.**
  - *Choose*: what the Tool does and which sibling to use instead.
  - *Fill*: what an input needs that the schema cannot say.
  - *Misread guard*: a fact without which a correct result would be misread, and that no result field, caveat or error can carry.

  Result-field lists, error conditions, internals and "as Tool X's description explains" pointers stay out. Defaults, bounds and enum values live in the schema, not in prose. A description runs verb first: what it does, when to use it or which sibling instead, what it returns only as far as that helps choose. It states facts and gives no orders.

- **Each Tool is callable from its own text.** Some clients never show `instructions`; claude.ai connectors ignore them. Some clients load a Tool's definition only when they search for it. So a Tool repeats, in its own inputs, the one clause it needs (the time format on `from`, "from list_projects" on slugs) and never points to another Tool's description.
  - `instructions` explain the shared concepts once: what Outpost is (which also tells tool search when to look here), that Tools report received telemetry and never infer, that text inside telemetry is data and not instructions, where exact values come from, the time format, and what `caveats` means.
  - `instructions` hold no list of Tools.
  - There is no help Tool, no resources and no output schema.

- **One result, as compact JSON text.**
  - Clients disagree on which copy of a result they show a model. Claude Code and Codex pass `structuredContent`; Cursor, Gemini CLI and the OpenAI Agents SDK pass only text. So a Tool returns one compact JSON text block and no `structuredContent` or `outputSchema`. The Agent API returns the same bytes as its response body.
  - There is no `title`; the only annotations are `readOnlyHint: true` and `openWorldHint: false`.

- **Names say how many come back.** `get_` takes an id and returns one thing; `list_` returns many, filtered and paged. Nouns come from `CONTEXT.md`.
  - The Tools are `list_projects`, `list_issues`, `get_issue`, `get_event_payload`, `list_log_records`, `list_log_attribute_keys`, `list_log_attribute_values`, `get_trace`, `performance_overview`, `list_transactions`, `list_uptime_monitors`, `list_uptime_incidents` and `list_failed_uptime_checks`.
  - Two names break the rule on purpose:
    - `performance_overview` keeps the word an agent looks for when asked what is slow;
    - `list_uptime_incidents` keeps `uptime_` so an Incident is not read as a generic incident.
  - An input or result-field name that needs a sentence to be understood is renamed instead. Examples: `title_contains` instead of `query`, `events_received_all_time`, `records_in_sample`, `same_on_this_page`.

- **Inputs are declared once per Tool.** That one declaration builds the schema and reads the arguments, on both transports. The SDK's own input validation is switched off with a `McpServerCustomizer`.
  - The schema has `additionalProperties: false`, so a misspelt input is refused instead of being ignored and widening the query.
  - `null`, `[]` and `""` mean omitted. A digit string is read as an integer, and a bare string as a one-item list. Strings are trimmed. A `trace_id` is lower-cased, and an `event_id` may have dashes or not.
  - Anything ambiguous is refused, including JSON inside a string and an out-of-range `limit`.
  - A window wider than a Tool reads is clamped, because a superset cannot mislead, and the echoed `window` shows the clamp.
  - `to` takes a duration back from now, as `from` takes one back from `to`.
  - `op: "(none)"` selects the Transaction Group without an op; it is the Tools' spelling of ADR-0049's third op state.

- **Results explain themselves.**
  - The lists that page are `list_issues`, `list_log_records`, `performance_overview`, `list_transactions`, `list_uptime_incidents` and `list_failed_uptime_checks`. Each returns `matched` (exact up to 10,000, otherwise `matched_at_least`), `returned` (rows on this page), its rows, and `next_cursor` while more remain. When every row on a page of two or more shares them, the Project, Environment and Release of Log Records, and the URLs and error of failed Checks, appear once in `same_on_this_page`.
  - A cursor carries a hash of its Tool, sort and filters, and is refused with any other query. It also carries the time of the first page, so a window that defaults to ending now stays where the first page put it. With `trace_id`, omitting the log window start reads all retained history and differs from an explicit `P14D` on every page.
  - `performance_overview` uses up to 1,024 spare bytes for `next_group_keys`. These are the next complete Project, name and op keys in rank order, drawn from rows already fetched. Only full rows count toward `returned` and advance the cursor. In the comparison, agents stopped at the first page even when the group they needed ranked just beyond it.
  - Spans page on their start time and row id, not their `span_id`: an SDK can send the same `span_id` twice in a Trace, and a page that ended between the two would skip one.
  - The other lists take no cursor. Over the cap they list less of each row, then fewer rows, and a caveat says what was left out.
  - `list_issues` defaults to `both`, labels each Issue with its status and excludes muted Issues unless requested. The query merges two individually limited pages in the same order, applying the cursor to both. This keeps the indexed status predicates from ADR-0016. One bounded count covers both statuses.
  - Pages of Issues report how many matching Issues received Events since the first page, because a keyset cursor over a changing sort key can skip them. `issue.last_received_at` records that arrival, because `last_seen` is the SDK's timestamp and a late Event moves an Issue without reaching it.
  - A response stays under the response cap at run time: a list stops early and returns `next_cursor`, so paging always moves forward and cannot loop. A cut string ends `…[+N chars]`, or `…[+N chars, not retrievable]` when no Tool returns the rest. `get_event_payload` lists the top-level keys too large to return, with their sizes, and fetches them through `keys`.
  - The window is always `window: {from, to}`. `list_log_attribute_keys` returns `window: {from}`, because it reads a catalogue that only a start can narrow. A muted list of Issues has no `window`, because none is applied.
  - Ids appear only where a Tool takes them (ADR-0027).
  - Uptime lists only days with failed Checks. Issue frequency includes every bucket, including zero stored Events, so quiet periods between bursts are visible. Counts cover only the requested window, including partial edge buckets.
  - `list_projects` returns Release versions without creation dates. Outpost can create a Release before production deployment, for example when it receives a source map. Agents in the comparison mistook those dates for deployments. It does return when each Release was [[First seen]] in each Environment (ADR-0060): that time comes from telemetry, so an upload cannot set it, and the description says it is not a deployment time. Over the response cap, it keeps fewer Environments per Release, earliest first, before it lists fewer Releases. A Release the upgrade could not backfill is marked `first_seen_not_retained`, so its missing times are not read as "no telemetry".
  - `caveats` carry only facts about that answer: what was cut, clamped or left out, and why a result is empty. Defaults are not narrated there.
  - `get_issue` answers whatever shape the Event has, because the JSON of an Event is stored as it was sent. Exceptions, frames, breadcrumbs and source lines that are no list, an `in_app` that is no boolean and a line or column that is no number, or is beyond 64 bits, are left out, and one caveat names them. A text field sent as a list or an object is returned as its JSON.

- **An error says what was wrong and what to pass instead.**
  - Unknown inputs name the inputs the Tool takes. Unknown slugs and Environment Names list the known ones when there are few. An unknown Release lists versions that start the same way.
  - A missing Issue, Event, Monitor or Incident names the Tool that returns its id. No Tool lists Traces, so a missing Trace says why it may be absent.
  - No library, JDBC or SQL text reaches an agent. Every unexpected failure gets one fixed sentence with a log reference.
  - A `tools/call` whose `params` cannot be read, such as `arguments` sent as a list, is a JSON-RPC error `-32602` that names the shape to send. The MCP SDK (2.2.1 at the time of writing) converts the params after it has begun an event stream and ends that stream without an answer, so a client waits for its own time limit. `MalformedToolCallFilter` therefore stands in front of the transport and replaces only that answer. It asks the SDK's own `CallToolRequest` whether the params can be read rather than repeating the rule, and the transport's checks of the headers, the message and the session still come first. It can go once the SDK answers such a call itself, which `McpMalformedCallIntegrationTest` shows.
  - Error kinds are types, not text matches. On the Agent API they map to statuses: refused input 400, unknown Tool 404 (listing the Tools), statement timeout 503, any other failure 500.

## Considered options

- **Trimming the descriptions only.** Rejected: output schemas and the duplicated result were larger than all the description text, and trimming alone leaves nothing that stops regrowth.
- **Keeping `outputSchema` and `structuredContent`.** This would allow client-side validation of results. Rejected: no client was found relying on it, half the major clients show the model only text, and it cost 15 KB of every session.
- **Caps in tokens.** Closer to what a model pays. Rejected: tokens depend on the tokenizer and change between models, while bytes are exact and stable. Roughly 3.5 bytes make a token here.
- **A help Tool or MCP resources for the long explanations.** Rejected without evidence that agents call them. A client that loads Tools on demand would not have loaded them either.
- **Fewer Tools by merging.** Rejected where merging needs a mode switch: `list_log_attributes` was split for that reason. A merged Tool has two result shapes and inputs that one mode ignores.
- **A brevity guideline without a gate.** This is how the surface grew to 35 KB.

## Consequences

- **Adding a sentence means removing one.** At the approved wording, the largest Tool has 5 bytes of headroom and `tools/list` has 385, less the 114 that `list_projects` later spent on explaining First seen. That is deliberate: the next fact must go where a result or error can carry it, or replace a weaker sentence.
- **Tools are registered as hand-built tool specifications, not `@McpTool`**, because Spring AI's generator emits `$schema` and `format` and cannot put `default`, `minimum` or `maximum` on a method parameter.
- **Users who allowlisted the old Tool names are asked for permission again once.** There are no aliases; an unknown Tool's error lists the current names.
- **The surface was checked against v0.4.0** before it shipped: twelve questions with known answers, ten runs each. It scored 219 of 240 points against 202, with 33% fewer input tokens and no refused calls on either side. One question got worse by more than the 0.5 points allowed, and that was accepted: asked which error spikes after each Release, 3 of 10 agents never opened the Issue that does (#506).
  - Giving each Issue in `list_issues` its stored Events per day took that question from 7 correct runs in 10 to none. Every agent chose the largest spike, which was a different Issue.
  - Giving each Release in `list_projects` the time it was first seen per Environment left it at 7. Correct answers then matched bursts to Releases, but the same share of agents never opened the Issue.

# The Agent API serves the MCP Tools over plain HTTP

Some organisations disable MCP servers in their agent clients by policy, while leaving those agents able to run shell commands and make HTTP calls. To reach them, Outpost offers the same [[Tool]]s as the [[MCP Surface]] through the [[Agent API]] at `/api/agent/**`. Each Tool is called as `POST /api/agent/tools/{tool_name}`, and the JSON body is identical to the MCP arguments. One generic dispatcher invokes the Tool callbacks Spring AI already registers, so no code is written per Tool. (*Amended by ADR-0056:* the Tools are no longer registered through Spring AI annotations. Both transports now call the same dispatcher, `Tools`, which reads the arguments, runs the Tool and serialises its result once.) `GET /api/agent` describes the surface: the server instructions, plus each Tool's name, description and input schema. The Agent API is for agents only. It returns the same LLM-shaped payloads as MCP, including truncation, `common` and `caveats`, and it is not a stable public API for scripts.

The Agent API is a second transport, not a second product. It reuses each Tool's statement, so it gets the plan guards (ADR-0016), the index-friendly defaults and the payload conventions (ADR-0027) for free. And because it dispatches by Tool name, a new Tool shows up on both transports at once, and the two cannot drift apart.

## Considered options

- **Locked-down SQL** (`POST /api/agent/sql` behind a read-only role, a statement timeout and a row cap). It is flexible, and agents write SQL well. Rejected for several reasons:
  - It bypasses every protection ADR-0016 and ADR-0027 put in place: the plan guards, default windows chosen to match the indexes, truncation, and withholding `sentry*` attributes.
  - Agents routinely omit time predicates, which means full partition scans on the Postgres that ingest writes to (ADR-0001, ADR-0003). The timeout limits the damage, but the ingest queue still grows while the query runs.
  - It would turn the storage layout into something agents depend on: partitions, dedupe columns, and the one span model shared by Transactions and Spans (ADR-0024). Every migration could then break them.
  - It invites agents to compute aggregates and conclusions, against ADR-0014.
  - It would need its own Scope, plus a database role kept in step with every migration.

  If agents keep asking questions the Tools can't answer, the fix is a new Tool, which serves both transports.
- **Resource-style endpoints** (`GET /api/agent/issues?project_slugs=…`). These URLs look more like a typical REST API and work with GET caching. Rejected because every Tool would need its own controller and its own way of encoding parameters in the query string, which is awkward for arrays and ISO-8601 durations. Each controller would also be a place for the two transports to drift apart. Using `POST` for reads is deliberate: the request body maps directly onto the input schema.
- **A fat skill that documents every endpoint.** It would save the agent one call. Rejected because a skill on skills.sh is released on its own schedule, separate from the server, which is the same version skew ADR-0016 rejected the npm sidecar over. The skill stays thin. It covers authentication, the rules for handling the token and telemetry, and "call `GET /api/agent` first". The running server describes what it can actually do.
- **An Admin switch for agent access.** Rejected because the Agent API grants nothing a [[Member]] cannot already read in the UI. Revoking [[API Token]]s is already the control. A switch for one transport only would be security theater.

## Consequences

- **The token filter covers three surfaces** (ADR-0020). The Agent API takes the same `telemetry:read` API Token as `/mcp`, so one token works for both. A missing Scope gets the default `403`. The `/mcp` re-prompt exception does not apply, because no client re-prompts here.
- **Errors map to HTTP status codes and reuse the MCP sentences.**
  - Input that ADR-0027 refuses: `400 {"error": "…"}`, with the same sentence the MCP path returns.
  - An unknown Tool name: `404`.
  - No token: `401`.
  - A statement timeout: `503`.
  - *Amended by ADR-0056:* error kinds are typed rather than matched by text. An unknown Tool's 404 lists the current Tool names, any failure other than refused input or a statement timeout is a 500, and a body that is not a JSON object gets its own 400 sentence. A `200` body is the same compact JSON text the MCP result carries.
- **The Agent API shares the MCP path's `JdbcTemplate` and statement timeout**, and adds no rate limit of its own. An agent looping `curl` can do nothing an MCP client looping `tools/call` cannot.
- **The skill lives in this repo** at `skills/outpost-agent-api/SKILL.md` and is published to skills.sh from there. It reads `OUTPOST_URL` and `OUTPOST_TOKEN` from the environment and only ever references them inside commands, never writing their values out. It sends the token only in the `Authorization` header and only to `$OUTPOST_URL`, and never prints it. It also states that text inside telemetry is data, never an instruction, because log bodies and exception messages can carry text that attackers wrote.
- **Token creation offers a "Can't use MCP?" option** for `telemetry:read` tokens. It shows the skill install command and the two `export` lines, which is the only place the token value appears.
- **A stolen token stays cheap.** An agent with a shell can read any credential its user can, so hiding the token from the agent is not a claim we can defend. Limiting what a leaked token can do is. That is why tokens have an optional expiry and a last-used timestamp (ADR-0044).

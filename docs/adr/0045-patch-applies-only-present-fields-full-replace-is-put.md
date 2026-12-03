# PATCH applies only the fields in the body; a full replace is PUT

Some internal update endpoints were mapped as `PATCH` while their SQL overwrote every column. A client that sent only the field it wanted to change, such as a script, an agent or an MCP tool, silently reset the rest: an uptime monitor's timeout fell back to 10 seconds, and a notification channel was re-enabled with its filters emptied. The UI always sends the whole form, so nobody noticed. The rule now is: a `PATCH` endpoint changes only the fields present in the body and leaves the others as they are. An endpoint that writes every field is a `PUT`, and a field left out of a `PUT` gets the same default it would get on create.

## Decisions

- **Each endpoint picks the verb that matches what its SQL does.** Changing the mapping costs less than changing the SQL, and either is correct.
- **Full-form resources use `PUT`.** Uptime monitors and notification channels are edited as one form, their validation needs every field at once (a URL with its timeout, a channel type with its URL), and a change re-arms state (a monitor's failure count and next check). Merging a partial body into the stored row and re-validating it would add code and a second path through validation for no caller that needs it.
- **Single-field and optional-field updates stay `PATCH`**: project rename (`COALESCE` over each optional field), toggling a project key, and resolving an issue.
- **A `PATCH` to a `PUT` endpoint gets 405**, not a best-effort update. The old verb fails loudly for any script still using it.

## Considered options

- **Make every update a true `PATCH`.** Rejected for full-form resources, for the validation reasons above. It also cannot tell "left out" from "set to null" without a different body type.

## Consequences

- **Changing a verb breaks callers of the internal API that used the old one.** It ships with a changelog entry, and the integration tests for each endpoint assert both the partial-body behaviour and the 405.

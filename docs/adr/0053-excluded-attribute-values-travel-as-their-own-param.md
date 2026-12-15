# Excluded Attribute values travel as their own param

An [[Attribute Filter]] can now say an [[Attribute]] does *not* equal a value. `GET /logs`, the timeline and the live tail take it as `attr_not=key=value`, repeatable, alongside `attr`. The MCP `search_logs` Tool, and through it the Agent API, takes it as `excluded_attribute_filters`. *Amended by ADR-0056:* the Tool is now `list_log_records`, the input `excluded_attribute_values`. Equality means what ADR-0018 says it means. The value expands into the same candidates, and the filter is their negated disjunction: `NOT (attributes @> c1 OR attributes @> c2)`. So `user.id ≠ 42` drops the number 42 and the string `"42"`. `LogAttributeFilter` writes both that SQL and the live-tail predicate, so the list and the tail agree (ADR-0049).

## Decisions

- **A record without the key passes.** It does not equal any value, so "does not equal" is true of it. This is also what the SQL does on its own: a containment on a missing key is false, and `NOT false` keeps the row. The other reading, "has the key and it differs", would be a presence filter plus a negation. Presence and absence filters stay out of scope.
- **A key carries one `=` filter or any number of `≠` filters, never both.** Several `≠` on one key are ANDed, because "not this logger and not that one" is the common case. An `=` already pins the value, so a `≠` beside it adds nothing or empties the list. The Logs page therefore replaces whatever a key holds when the other kind is added. In a hand-typed URL that has both kinds on a key, the `=` wins and the `≠` filters are dropped, matching ADR-0018's rule that the last `=` wins. The server does not enforce the rule. It ANDs whatever it is sent, which is still well defined.
- **Attributes only.** Environment, Project and level are not negated this way. To exclude an Environment Name, deselect it in the global Environment filter.
- **`attr_not` without a value excludes nothing.** There is no "lacks key" filter, so a bare key is dropped, as a bare key on the Logs page's `attr` is.

## Considered options

- **`attr=key!=value` in the existing param.** One param, but `!=` is ambiguous with ADR-0018's split on the first `=`: a key ending in `!` would read back as a negated filter on a shorter key. It would also change what an existing `attr` value means for saved links and MCP callers. A separate param leaves `attr` exactly as it was.
- **A record without the key is excluded.** Rejected above. It makes `≠` quietly imply presence, and the SQL would need a `jsonb_exists` beside every negation.

## Consequences

- **An exclusion cannot use the GIN index.** No index serves a `NOT (… @> …)`, so the list walks `idx_log_ts_id` and drops matching rows as it goes. Excluding a rare value costs about what an unfiltered page costs, and `LogQueryPerformanceTest` guards that. Excluding a value that most of the window holds reads further back to fill a page, the same shape as the common-value case in ADR-0018, and is not guarded.

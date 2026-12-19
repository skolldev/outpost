# Telemetry filters are one module per table family; Issues keep their own

Five statement builders in the `query` package each wrote out the same window, Project, Environment, Release and search-text predicates, and the copies drifted from ADR-0026. Trace search ended its window at `to` instead of before it. Search text reached `ILIKE` unescaped, so `%` and `_` acted as wildcards while the Log Record live tail matched them literally. Transaction Groups rejected a backwards window that every other list clamped. One filter module per table family now writes those predicates: `TransactionFilter` for `txn` and `LogRecordFilter` for `log_record`, both using a shared `TimeWindow`.

## Decisions

- **One filter per table family, not one generic filter.** The families filter on different things: a [[Log Record]] by level, `trace_id` and [[Attribute]]s, a [[Transaction]] by name, op and duration. A generic filter would need a column map, and every family-specific predicate would bypass it.
- **Issues keep their own builder.** An [[Issue]]'s window is an overlap test (`last_seen >= from`, `first_seen <= to`) rather than a timestamp inside `[from, to)`. Ignored Issues widen it (ADR-0026, #226). Environment and Release are matched through `issue_env_stats` and `issue_release_env_stats` rather than columns on the row. With a Release in the filter, the Environments and the window are read from that Release's rollup rows instead (ADR-0060), and an ignored Issue no longer widens the window: a dropped Event is not known to be on any Release. *Amended by ADR-0062:* a page's absolute `window` replaces the overlap test with a match on retained Events, and muted Issues do not widen it. A shared filter would share only the Project list and the search text, so it would look shared without being shared. The Issue builder uses the shared search-text helper and nothing else.
- **`op` has three states: any, none, or exactly one value.** Trace search reads an absent `op` as any and `no_op=true` as none, and rejects both at once. A [[Transaction Group]]'s key is an exact name plus an op or none, written as the two branches ADR-0028 requires so `idx_txn_performance` keeps its third column.
- **`LogRecordFilter` produces both the SQL and the live-tail predicate**, as `LogAttributeFilter` does for Attributes (ADR-0018), so the list and the tail cannot disagree. `LogRecordFilterTest` runs both over the same stored Log Records.
- **`TimeWindow` owns the window.** It is half-open with either bound optional, clamps a backwards window to an empty one, and applies a cap such as the 30 days Transaction Group statistics allow (ADR-0028), reporting whether the cap clamped it. A window that starts after its end, including one starting after now with no end given, becomes an empty window at its end. The Tools still reject a backwards window before building one (ADR-0027); the UI endpoints clamp it (ADR-0026).
- **`has_errors`, sort and cursor stay outside the filter.** They decide which statements run (ADR-0048) and in what order, not which rows match.
- **Builders take a filter instead of positional parameters.** The `build…Query` factories stay package-private, and the guards still `EXPLAIN` their output (ADR-0016).

## Considered options

- **An Issue filter alongside the other two.** Rejected for the reasons above. Revisit if Issues gain row-level Environment or Release columns.
- **Rewriting `QueryPlans` call sites to build filters.** Deferred. `QueryPlans` keeps its positional signatures and builds the filter inside, because replacing it with a recorder of what an endpoint actually ran is a separate change.

## Consequences

- A new Log Record or Transaction filter is added in one module, and every builder, the Tools and the live tail pick it up.
- A predicate's text and order are now decided in one place per family, so a change to one shows up in every statement that family's guards cover.
- `find_transactions` no longer writes its predicates in `idx_txn_performance` order, which ADR-0027 recorded; it is amended to say so.

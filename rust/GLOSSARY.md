# Names in the Rust port

[`CONTEXT.md`](../CONTEXT.md) defines every domain term, and its _Avoid_ lists apply to Rust names too. This file only records how a term is spelled in Rust when that is not obvious. Add a row when a unit brings a new one.

| Term | Rust name | Note |
| --- | --- | --- |
| Transaction | `Txn` | As in the `txn` table and ADR-0024. `Transaction` is a database transaction |
| Log Record | `LogRecord` | Never `Log` |
| Outpost User | `OutpostUser` | Table `app_user`. `ApplicationUser` is a monitored Project's end user |
| Project Key | `ProjectKey` | The public DSN key, not an `ApiToken` |
| Dropped, Rejected, Discarded by SDK | `Dropped`, `Rejected`, `DiscardedBySdk` | Three different outcomes: see `CONTEXT.md` |

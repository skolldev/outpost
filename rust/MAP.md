# Map of the Rust port

**Goal:** a standalone Rust server that replaces `server/`, uses less memory, and can be swapped with the Java server on the same database.

**State:** decisions settled (ADR-001 to ADR-014). Next: record the Java server, then the front door.

Read [DECISIONS.md](DECISIONS.md) first, then [GLOSSARY.md](GLOSSARY.md), then the file in `research/` for the unit you take.

## Units

Lines are the analyzer's count. A unit in a later wave depends on units in earlier ones. States: `open`, `claimed by <session> <date and time>`, `done`.

| Wave | Unit (`server/src/main/java/dev/outpost/`) | Lines | State |
| ---: | --- | ---: | --- |
| 0 | root, `config/`, `logging/`, `db/` | 378 | open |
| 0 | `selfmonitoring/` | 188 | open |
| 0 | `artifacts/` | 472 | open |
| 1 | `auth/` | 1,090 | open |
| 1 | `notifications/` | 969 | open |
| 1 | `symbolication/` | 643 | open |
| 2 | `ingest/` and `pipeline/`, one piece | 4,858 | open |
| | **Measure memory and ingest (ADR-002): continue or stop** | | |
| 3 | `retention/` | 496 | open |
| 4 | `query/` and `uptime/`, one piece | 7,331 | open |
| 5 | `health/` | 655 | open |

## Open questions

- How the Rust server is released: decided before the cutover wave.
- Smaller points with a suggestion are in the last section of each file in [research/](research/).

## Out of scope

`ui/`, `tui/`, `site/`, `demo/`, `server/scripts/ingest-readiness/` (ADR-001), and any schema change (ADR-003).

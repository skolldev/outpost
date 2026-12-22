# Map of the Rust port

**Goal:** a standalone Rust server that replaces `server/`, uses less memory, and can be swapped with the Java server on the same database.

**State:** the Java server is recorded (567 requests, 86 of 88 routes) and the front door in `app/` passes all of them. Every request still goes to Java. No unit is ported.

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

## Known behaviour to copy

Faults the recording shows. They are fixed on `main`, not here (ADR-008), so record again after a merge that fixes one.

- Malformed cursors, a key for a missing Project, and a chunk upload that is not multipart answer 500.
- An Event with a NUL character is answered with 200 and then lost.
- More than 50 parts in a chunk upload are refused, though 64 are advertised. Not recorded.

## Open questions

- How the Rust server is released: decided before the cutover wave.
- Smaller points with a suggestion are in the last section of each file in [research/](research/).

## Out of scope

`ui/`, `tui/`, `site/`, `demo/`, `server/scripts/ingest-readiness/` (ADR-001), and any schema change (ADR-003).

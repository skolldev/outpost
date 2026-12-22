#!/usr/bin/env python3
"""`db.py reset` starts a shard's database from the seed. `db.py dump` prints the rows that the last request
removed (-) and added (+)."""

import collections
import os
import pathlib
import sys

import pg

PORT = int(os.environ.get("RECORDING_DB_PORT", "5450"))
DATABASE = "outpost_" + os.environ.get("RECORDING_SHARD", "0")

LAST = pathlib.Path(os.environ.get("RECORDING_WORK", "/tmp/outpost-recording")) / f"dump-{DATABASE}"


def rows():
    return pg.run(PORT, DATABASE, (pathlib.Path(__file__).parent / "dump.sql").read_text())


if sys.argv[1] == "reset":
    pg.run(PORT, "postgres", f"DROP DATABASE IF EXISTS {DATABASE} WITH (FORCE)")
    pg.run(PORT, "postgres", f"CREATE DATABASE {DATABASE} TEMPLATE outpost_seeded STRATEGY FILE_COPY")
    # A token's use is written at most every five minutes. Only the fresh one shows it, whichever request comes first.
    pg.run(PORT, DATABASE, "UPDATE api_token SET last_used_at = now() WHERE name <> 'never used'")
    LAST.write_text("\n".join(rows()))
else:
    now = rows()
    before, after = collections.Counter(LAST.read_text().split("\n")), collections.Counter(now)
    LAST.write_text("\n".join(now))
    for row in sorted((before - after).elements()):
        print("-", row)
    for row in sorted((after - before).elements()):
        print("+", row)

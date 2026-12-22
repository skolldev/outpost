#!/usr/bin/env python3
"""Collects second-page cursors from a running server into cursors.json. The seed is fixed, so they are too.

An agent Tool's cursor also holds the moment of the first read, which is replaced with a fixed one.
"""

import base64
import json
import sys
import urllib.request
import zlib

import cases as recording

BASE = sys.argv[1]


def ask(path, headers, body=None):
    data = json.dumps(body).encode() if body is not None else None
    with urllib.request.urlopen(urllib.request.Request(BASE + path, data, headers)) as answer:
        return json.load(answer)


found = {}
W = recording.WINDOW
for name, path in {
    "issues": "/issues", "issues-by-count": "/issues?sort=event_count", "issues-by-first": "/issues?sort=first_seen", "issue-events": "/issues/1/events",
    "logs": "/logs?" + W, "logs-asc": "/logs?order=asc&" + W, "traces": "/traces?" + W,
}.items():
    cursor = ask("/api/internal" + path, {"Cookie": recording.ADMIN})["next_cursor"]
    assert cursor, f"{name} has one page"
    found[name] = cursor

agent = {}
for name, (tool, arguments) in {
    "issues": ("list_issues", {**recording.PERIOD, "limit": 3}), "logs": ("list_log_records", {**recording.PERIOD, "limit": 5}),
    "performance": ("performance_overview", {**recording.PERIOD, "limit": 2}),
    "transactions": ("list_transactions", {"project_slug": "shop", "name": "GET /orders/{id}", "limit": 2, **recording.PERIOD}),
}.items():
    answer = ask("/api/agent/tools/" + tool, {"Authorization": f"Bearer {recording.READ}", "Content-Type": "application/json"}, arguments)
    cursor = answer["next_cursor"]
    parts = zlib.decompress(base64.urlsafe_b64decode(cursor + "=" * (-len(cursor) % 4))).decode().split("|", 3)
    parts[2] = "2026-01-25T00:00:00Z"
    agent[name] = (tool, {**arguments, "cursor": recording.b64(zlib.compress("|".join(parts).encode()))})
found["agent"] = agent
recording.CURSORS_FILE.write_text(json.dumps(found, indent=1) + "\n")
print(f"{len(found) - 1 + len(agent)} cursors")

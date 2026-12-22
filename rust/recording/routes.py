#!/usr/bin/env python3
"""Lists the routes the Java controllers declare that no request in cases.py reaches."""

import pathlib
import re

import cases

SOURCE = pathlib.Path(__file__).resolve().parents[2] / "server/src/main/java/dev/outpost"
CONSTANTS = {"InvitationRedemptionController.PATH": "/api/internal/auth/invitation", "PasswordResetRedemptionController.PATH": "/api/internal/auth/reset",
             "PATH": "/api/internal/self-monitoring"}


def paths(arguments):
    for name, value in CONSTANTS.items():
        if arguments.strip() == name:
            return [value]
    return [p for p in re.findall(r'"([^"]*)"', arguments.split("consumes")[0].split("params")[0])] or [""]


routes = []
for file in sorted(SOURCE.rglob("*Controller.java")):
    text = file.read_text()
    head, _, body = text.partition("class ")
    base = re.search(r"@RequestMapping\((.*?)\)\n", head)
    for prefix in paths(base[1]) if base else [""]:
        for verb, _, arguments in re.findall(r"@(Get|Post|Put|Patch|Delete)Mapping(\((.*?)\))?\n", body):
            routes += [(verb.upper(), prefix + p, "live=true" in arguments) for p in paths(arguments)]

missing = []
for method, path, live in routes:
    pattern = re.compile(re.sub(r"\{[^}]+\}", "[^/]+", path.replace(r"{projectId:\\d+}", "{id}")) + r"(\?.*)?")
    if live or not any(r["method"] == method and pattern.fullmatch(r["path"]) for r in cases.requests):
        missing.append(f"{method} {path}" + (" (live)" if live else ""))
print(f"{len(routes)} routes, {len(routes) - len(missing)} recorded. Not recorded:", *missing, sep="\n  ")

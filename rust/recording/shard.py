"""Copies the recorded cases of the requests on standard input, and the settings with only those cases listed."""

import json
import pathlib
import shutil
import sys

source, target = map(pathlib.Path, sys.argv[1:])
names = [json.loads(line)["name"] for line in sys.stdin]
settings = json.loads((source / "rust-anything.json").read_text())
unknown = set(names) - set(settings["recorded"])
assert not unknown, f"not recorded yet, run record.sh: {sorted(unknown)}"
for name in names:
    for part in ("toml", "body", "effects"):
        file = source / "http" / f"{name}.{part}"
        if file.exists():
            shutil.copy(file, target / "http")
settings["recorded"] = names
(target / "rust-anything.json").write_text(json.dumps(settings))

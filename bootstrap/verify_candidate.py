"""Trusted, read-only acceptance of candidate scope and pilot deliverables."""

import json
import os
from pathlib import Path
import stat
import subprocess
import sys

HERE = Path(__file__).resolve().parent


def git(*args):
    return subprocess.check_output(["git", "--no-optional-locks", "-c", "core.fsmonitor=false", *args])


def paths(*args):
    return {os.fsdecode(item) for item in git(*args).split(b"\0") if item}


baseline, task_id = sys.argv[1:]
tasks = json.loads((HERE / "roadmap.json").read_text())["tasks"]
task = next(task for task in tasks if task["id"] == task_id)
if git("rev-parse", "HEAD").decode().strip() != baseline:
    sys.exit("Wrong baseline or candidate committed changes.")
changed = paths("diff", "--no-renames", "--name-only", "-z", baseline)
changed |= paths("ls-files", "--others", "--exclude-standard", "-z")
if not changed or any(
    not any(path == scope or scope.endswith("/") and path.startswith(scope) for scope in task["paths"])
    for path in changed
):
    sys.exit(f"Unexpected changed paths: {sorted(changed)}")

for filename in changed:
    path = Path(filename)
    while path != Path("."):
        if path.is_symlink():
            sys.exit(f"Symlink in candidate path: {path}")
        path = path.parent

if evidence := task.get("pilot_evidence"):
    path = Path(task["paths"][0])
    if changed != {str(path)} or not stat.S_ISREG(path.stat().st_mode) or path.stat().st_size > 8192:
        sys.exit("Expected exactly one small regular pilot document.")
    text = path.read_text()
    if not text.endswith("\n") or any(marker not in text for marker in evidence):
        sys.exit("Pilot document is missing required acceptance evidence.")
print(f"{task_id}: candidate scope and automated checks passed.")

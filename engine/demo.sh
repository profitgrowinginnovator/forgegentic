#!/bin/sh
set -eu

case "${1:-}" in
    one|three) mode=$1 ;;
    *) echo "usage: $0 one|three [run-directory]" >&2; exit 2 ;;
esac

engine=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
repo=$(git -C "$engine" rev-parse --show-toplevel)
root=${2:-"$engine/target/live-$mode"}
mkdir -p "$root"
root=$(CDPATH='' cd -- "$root" && pwd)
python=$(command -v python3)

"$python" - "$root/plan.json" "$python" "$engine/demo_check.py" "$mode" <<'PY'
import json
import os
import sys
from pathlib import Path

plan_file, python, verifier, mode = sys.argv[1:]
names = ["single"] if mode == "one" else ["alpha", "beta", "gamma"]
tasks = []
for name in names:
    path = f"engine/demo-{name}.txt"
    line = f"verified-codex-{name}"
    tasks.append({
        "id": name,
        "depends_on": [],
        "prompt": (
            f"Track B demonstration. Create only {path}, containing exactly "
            f"the single line {line} with a trailing newline. Do not commit."
        ),
        "acceptance": [python, verifier, path, line],
        "attempts": 1,
        "timeout_secs": 120,
    })
if model := os.environ.get("FORGEGENTIC_CODEX_MODEL"):
    for task in tasks:
        task["model"] = model
Path(plan_file).write_text(json.dumps({"parallelism": len(tasks), "tasks": tasks}))
PY

exec "${FORGEGENTIC_DEMO_BIN:-$engine/target/debug/forgegentic}" run "$repo" "$root/plan.json" "$root"

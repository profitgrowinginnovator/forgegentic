"""Trusted verifier for the live Codex smoke tasks."""

import subprocess
import sys
from pathlib import Path

path, line = sys.argv[1:]
status = subprocess.check_output(
    ["git", "status", "--porcelain=v1", "--untracked-files=all", "-z"]
)
if status != f"?? {path}\0".encode():
    sys.exit(f"Unexpected worktree changes: {status!r}")
if Path(path).is_symlink() or Path(path).read_bytes() != (line + "\n").encode():
    sys.exit(f"Unexpected contents: {path}")

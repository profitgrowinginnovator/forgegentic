"""Prepare the v0.1.1 native pilot from previously accepted output."""

import argparse
import hashlib
import json
from pathlib import Path
import sys

ARTIFACTS = {
    "alpha": (0, "engine/demo-alpha.txt", hashlib.sha256(b"verified-codex-alpha\n").hexdigest()),
    "pilot-sql": (0, "docs/bootstrap/PILOT-SQL.md", "1152704f5eba01d1e2b26f70add9532e9d94e8be8633a8a257652d282521c4c2"),
    "pilot-wire": (1, "docs/bootstrap/PILOT-WIRE.md", "f80a02a6accef12856a6dd406f30c2079f511a0f07068f1529781b39e2494324"),
    "pilot-browser": (2, "docs/bootstrap/PILOT-BROWSER.md", "3448af9348d01b5e73a5032e61dd847feb69f096d7f17d42319ded79bb428f36"),
}
RECEIPT = "docs/bootstrap/PILOT-INTEGRATED.md"
RECEIPT_CONTENT = "All four independently verified pilot artifacts are present.\n"


def verify_file(path, expected):
    if path.is_symlink() or not path.is_file() or hashlib.sha256(path.read_bytes()).hexdigest() != expected:
        raise SystemExit(f"Unexpected bytes or file type: {path}")
    print(f"Verified {path}: {expected}")


def verify(task):
    if task in ARTIFACTS:
        _, path, expected = ARTIFACTS[task]
        verify_file(Path(path), expected)
    elif task in ("integrated-proof", "post-integration"):
        present = 0
        for _, path, expected in ARTIFACTS.values():
            if task == "integrated-proof" or Path(path).exists():
                verify_file(Path(path), expected)
                present += 1
        if not present:
            raise SystemExit("Integration checkout contains no pilot artifacts")
        if task == "integrated-proof" or Path(RECEIPT).exists():
            verify_file(Path(RECEIPT), hashlib.sha256(RECEIPT_CONTENT.encode()).hexdigest())
    else:
        raise SystemExit(f"Unknown verifier task: {task}")


def prepare(args):
    args.output.mkdir(mode=0o700)
    inputs = args.output / "inputs"
    inputs.mkdir(mode=0o700)
    verifier = [sys.executable, str(Path(__file__).resolve()), "verify"]
    tasks = []
    for task, (position, path, expected) in ARTIFACTS.items():
        source_run = args.alpha if task == "alpha" else args.previous
        attempt = source_run / f"task-{position}-attempt-1"
        source = attempt / "tree" / path
        if (attempt / "outcome").read_text() != "passed":
            raise SystemExit(f"Previous independent acceptance did not pass for {task}")
        verify_file(source, expected)
        staged = inputs.resolve() / task
        with staged.open("xb") as output:
            output.write(source.read_bytes())
        verify_file(staged, expected)
        staged.chmod(0o400)
        prompt = (
            f"Reproduce the existing verified Forgegentic pilot artifact byte for byte. "
            f"Copy the read-only file {str(staged)!r} to the relative path {path!r}. "
            "Edit no other paths. Do not commit. Stop after confirming the bytes match; "
            "the scheduler will run the independent verifier."
        )
        tasks.append(dict(id=task, scope=[path], depends_on=[], prompt=prompt,
                          acceptance=verifier + [task], attempts=1, timeout_secs=300, model=args.model))
    tasks.append(dict(
        id="integrated-proof", scope=[RECEIPT], depends_on=list(ARTIFACTS),
        prompt=f"Confirm that the four prerequisite artifacts are present in your baseline: "
               f"{', '.join(path for _, path, _ in ARTIFACTS.values())}. "
               f"Create only {RECEIPT} with exactly this line and a trailing newline: "
               f"{RECEIPT_CONTENT.strip()} Do not commit.",
        acceptance=verifier + ["integrated-proof"], attempts=1, timeout_secs=300, model=args.model,
    ))
    (args.output / "plan.json").write_text(json.dumps({
        "parallelism": 4,
        "integration": {"branch": args.branch, "verify": verifier + ["post-integration"]},
        "tasks": tasks,
    }, indent=2) + "\n")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    modes = parser.add_subparsers(dest="mode", required=True)
    check = modes.add_parser("verify")
    check.add_argument("task")
    plan = modes.add_parser("prepare")
    for arg in ("alpha", "previous", "output"):
        plan.add_argument(f"--{arg}", type=Path, required=True)
    plan.add_argument("--branch", required=True)
    plan.add_argument("--model", default="gpt-6.2-sol")
    args = parser.parse_args()
    if args.mode == "prepare":
        prepare(args)
    else:
        verify(args.task)


if __name__ == "__main__":
    main()

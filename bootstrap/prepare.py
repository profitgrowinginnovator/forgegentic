"""Render one reviewed batch as the native Forgegentic run plan. This never starts workers."""

import argparse
import json
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent


def load_roadmap():
    roadmap = json.loads((HERE / "roadmap.json").read_text())
    tasks = {}
    for task in roadmap["tasks"]:
        task_id = task["id"]
        if task_id in tasks or not re.fullmatch(r"[a-z0-9-]+", task_id):
            raise ValueError(f"Invalid or duplicate task ID: {task_id}")
        if any(dep not in tasks or tasks[dep]["wave"] >= task["wave"] for dep in task["depends_on"]):
            raise ValueError(f"Dependencies for {task_id} must precede it in an earlier wave")
        tasks[task_id] = task
    return tasks


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--task", action="append", required=True, help="Repeat for each task in a batch.")
    parser.add_argument("--accepted", action="append", default=[], help="Reviewed prerequisite already promoted into the baseline.")
    parser.add_argument("--approved", action="append", default=[], help="Approval recorded by the operator.")
    parser.add_argument("--baseline", required=True)
    parser.add_argument("--model", help="Pinned Codex model, when supplied.")
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    if not re.fullmatch(r"[a-f0-9]{40}", args.baseline):
        parser.error("Use a full Git SHA-1 baseline.")
    if len(args.task) != len(set(args.task)) or not 1 <= len(args.task) <= 3:
        parser.error("Select one to three distinct tasks.")
    tasks = load_roadmap()
    accepted = set(args.accepted)
    approved = set(args.approved)
    selected = []
    all_paths = []
    for task_id in args.task:
        if task_id not in tasks:
            parser.error(f"Unknown task {task_id}")
        task = tasks[task_id]
        if set(task["depends_on"]) - accepted:
            parser.error(f"{task_id} has prerequisites awaiting promotion.")
        if set(task["approval"]) - approved:
            parser.error(f"{task_id} needs explicit operator approval.")
        for path in task["paths"]:
            if any(path.startswith(other) or other.startswith(path) for other in all_paths):
                parser.error(f"Tasks overlap at {path}")
        all_paths.extend(task["paths"])
        prompt = (
            f"{task['scope']} Interface: {task['interface']} "
            f"Edit only: {', '.join(task['paths'])}. "
            f"Operator acceptance: {'; '.join(task['review_checks'])}. "
            "Leave a reviewable uncommitted diff. Do not commit or change the baseline."
        )
        selected.append({
            "id": task_id,
            "depends_on": [],
            "prompt": prompt,
            "acceptance": [sys.executable, str(HERE / "verify_candidate.py"), args.baseline, task_id],
            "attempts": task["attempts"],
            "timeout_secs": task["timeout_secs"],
            **({"model": args.model} if args.model else {}),
        })
    with args.output.open("x") as output:
        json.dump({"parallelism": len(selected), "tasks": selected}, output, indent=2)
        output.write("\n")


if __name__ == "__main__":
    main()

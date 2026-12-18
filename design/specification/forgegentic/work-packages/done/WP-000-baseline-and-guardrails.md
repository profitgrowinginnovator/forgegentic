---
{
  "schema_version": 1,
  "id": "WP-000",
  "type": "work_package",
  "title": "Bootstrap: freeze stable baseline",
  "revision": 1,
  "status": "proposed",
  "role": "ROLE-REVIEW",
  "depends_on": [],
  "implements": [
    "US-019",
    "US-020"
  ],
  "components": [
    "COMP-010"
  ],
  "priority": "P0"
}
---

# Bootstrap: freeze stable baseline

## Implementation
Before all code, inspect current branch, worktree and AGENTS.md; record actual SHA/version, build/test commands and tool versions. Do not reset dirty files or reuse a running stable binary. Copy the pack into a separate Next branch and pin external stable binary, trusted state and verifier workspace. Record initial limits and actual approval. Produce baseline report incl failures, not fabricated green. This is the only IDE/Codex setup step needed to start dispatch.

## Exit gate
Baseline recorded; trusted verifier location and artifact digest known; candidate branch separate; owner mandate requested if absent.

## Execution requirements
Resolve exact writable paths against current baseline; check overlap with concurrent tasks; use independently admitted test harness. Work in isolated candidate. Provide structured outcome, evidence and unresolved issues. A work package is not marked complete simply because Codex exits successfully.

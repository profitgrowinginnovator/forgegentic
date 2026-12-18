---
{
  "schema_version": 1,
  "id": "WP-008",
  "type": "work_package",
  "title": "Autonomous second self-build and targeted repair",
  "revision": 1,
  "status": "proposed",
  "role": "ROLE-DIAG",
  "depends_on": [
    "WP-005",
    "WP-006",
    "WP-007"
  ],
  "implements": [
    "US-011",
    "US-012",
    "US-014",
    "US-019",
    "US-020"
  ],
  "components": [
    "COMP-002",
    "COMP-003",
    "COMP-005",
    "COMP-007",
    "COMP-010"
  ],
  "priority": "P0"
}
---

# Autonomous second self-build and targeted repair

## Implementation
Connect planner to runtime, QA and merge queue. Use Next side-by-side under stable verification to build a second real scoped improvement; inject test failure, classify and repair, verify combined commit. No IDE or per-task approval after mandate; keep explicit promotion. Wire minimal CLI start/status/cancel and durable progress; do not block this proof on full dashboard.

## Exit gate
TC-011/012/014/019 pass; core portion TC-020 proven; zero routine intervention after mandate in this scoped run. If fails, remain on Stable and record exact blocker.

## Execution requirements
Resolve exact writable paths against current baseline; check overlap with concurrent tasks; use independently admitted test harness. Work in isolated candidate. Provide structured outcome, evidence and unresolved issues. A work package is not marked complete simply because Codex exits successfully.

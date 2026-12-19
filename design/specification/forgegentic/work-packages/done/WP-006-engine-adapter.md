---
{
  "schema_version": 1,
  "id": "WP-006",
  "type": "work_package",
  "title": "Persistent worker runtime and typed adapter",
  "revision": 1,
  "status": "proposed",
  "role": "ROLE-DEV",
  "depends_on": [
    "WP-004"
  ],
  "implements": [
    "US-006",
    "US-007",
    "US-008",
    "US-009"
  ],
  "components": [
    "COMP-003",
    "COMP-004"
  ],
  "priority": "P0"
}
---

# Persistent worker runtime and typed adapter

## Implementation
Refactor existing scheduler narrowly: adapter around exec, event-driven ready scheduling with stable tie-break, durable run events, process reconciliation, cancellation propagation, aggregate budget. Reuse existing tests. Avoid overlapping integration ref changes; agree shared API. Apply WP-005 publication policy before claiming autonomous end-to-end.

## Exit gate
TC-006–009 pass including newly free slot, crash, real smoke, cancellation and budget.

## Execution requirements
Resolve exact writable paths against current baseline; check overlap with concurrent tasks; use independently admitted test harness. Work in isolated candidate. Provide structured outcome, evidence and unresolved issues. A work package is not marked complete simply because Codex exits successfully.

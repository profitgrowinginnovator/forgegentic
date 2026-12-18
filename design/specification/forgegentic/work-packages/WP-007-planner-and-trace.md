---
{
  "schema_version": 1,
  "id": "WP-007",
  "type": "work_package",
  "title": "Role-driven change plans and spec-to-evidence trace",
  "revision": 1,
  "status": "proposed",
  "role": "ROLE-PLAN",
  "depends_on": [
    "WP-004"
  ],
  "implements": [
    "US-003",
    "US-004",
    "US-005",
    "US-010"
  ],
  "components": [
    "COMP-001",
    "COMP-002",
    "COMP-005"
  ],
  "priority": "P0"
}
---

# Role-driven change plans and spec-to-evidence trace

## Implementation
Implement trace mapping, artifact validation, role contracts, planner artifact and trusted deterministic plan compiler. Start with typed curated fixed seed, then role-generated plan. QA freeze and profile binding before implementation. Scope checker rejects collisions; external verifiers only. No change to scheduler module during parallel runtime work.

## Exit gate
TC-003–005 and TC-010 pass; two tasks dispatched through integrated runtime later.

## Execution requirements
Resolve exact writable paths against current baseline; check overlap with concurrent tasks; use independently admitted test harness. Work in isolated candidate. Provide structured outcome, evidence and unresolved issues. A work package is not marked complete simply because Codex exits successfully.

---
{
  "schema_version": 1,
  "id": "WP-011",
  "type": "work_package",
  "title": "Full benchmark, product walkthrough and promotion decision",
  "revision": 1,
  "status": "proposed",
  "role": "ROLE-REVIEW",
  "depends_on": [
    "WP-009",
    "WP-010"
  ],
  "implements": [
    "US-020"
  ],
  "components": [
    "COMP-010",
    "COMP-005"
  ],
  "priority": "P1"
}
---

# Full benchmark, product walkthrough and promotion decision

## Implementation
Demonstrate self-hosting using Studio and autonomous local deployment. Compare baseline workload with IDE + Codex on matching config if feasible, record human interventions and outcomes; publish only with authority. Propose explicit stable promotion with rollback proof. Do not claim superior performance if comparator not run.

## Exit gate
TC-020 fully verified, complete evidence map, operator decision, stable rollback plan and explicit release metadata.

## Execution requirements
Resolve exact writable paths against current baseline; check overlap with concurrent tasks; use independently admitted test harness. Work in isolated candidate. Provide structured outcome, evidence and unresolved issues. A work package is not marked complete simply because Codex exits successfully.

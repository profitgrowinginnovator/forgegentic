---
{
  "schema_version": 1,
  "id": "WP-010",
  "type": "work_package",
  "title": "Release pipeline and operations",
  "revision": 1,
  "status": "proposed",
  "role": "ROLE-OPS",
  "depends_on": [
    "WP-008"
  ],
  "implements": [
    "US-017",
    "US-018"
  ],
  "components": [
    "COMP-009"
  ],
  "priority": "P1"
}
---

# Release pipeline and operations

## Implementation
Connect accepted merged commit to immutable artifact, local test deployment and product-specific functional verification; reuse Docker provider. Add observed health, dedup incidents, scoped rollback and repair pipeline. Separate deployment profile approval from generic worker policy.

## Exit gate
TC-017 and TC-018 pass; prior release preserved on failure.

## Execution requirements
Resolve exact writable paths against current baseline; check overlap with concurrent tasks; use independently admitted test harness. Work in isolated candidate. Provide structured outcome, evidence and unresolved issues. A work package is not marked complete simply because Codex exits successfully.

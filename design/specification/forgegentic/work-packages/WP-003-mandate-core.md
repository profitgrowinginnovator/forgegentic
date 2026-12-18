---
{
  "schema_version": 1,
  "id": "WP-003",
  "type": "work_package",
  "title": "First self-build worker B: scoped mandate admission",
  "revision": 1,
  "status": "proposed",
  "role": "ROLE-DEV",
  "depends_on": [
    "WP-001"
  ],
  "implements": [
    "US-013"
  ],
  "components": [
    "COMP-006"
  ],
  "priority": "P0"
}
---

# First self-build worker B: scoped mandate admission

## Implementation
Implement a pure deterministic Rust mandate-admission module against pinned contract; check identity/ref, spec/hash, file scopes and budgets, deny missing/revoked/expired policy. New isolated files e.g. engine/src/mandate/**; no shared wiring yet. No real authorization changes before integration verification.

## Exit gate
TC-013 core admission assertions independently pass; later runtime integration gate still mandatory.

## Execution requirements
Resolve exact writable paths against current baseline; check overlap with concurrent tasks; use independently admitted test harness. Work in isolated candidate. Provide structured outcome, evidence and unresolved issues. A work package is not marked complete simply because Codex exits successfully.

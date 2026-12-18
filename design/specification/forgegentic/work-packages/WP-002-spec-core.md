---
{
  "schema_version": 1,
  "id": "WP-002",
  "type": "work_package",
  "title": "First self-build worker A: specification parser and graph",
  "revision": 1,
  "status": "proposed",
  "role": "ROLE-DEV",
  "depends_on": [
    "WP-001"
  ],
  "implements": [
    "US-001",
    "US-002"
  ],
  "components": [
    "COMP-001"
  ],
  "priority": "P0"
}
---

# First self-build worker A: specification parser and graph

## Implementation
Implement isolated Rust specification module, using current dependencies (JSON subset metadata) and input limits. Expose agreed parser/validation/impact interface. Assign exact new files such as engine/src/specification/**, no shared module registration until integration. Run independent harness against candidate; include malformed and dependency-cycle cases.

## Exit gate
TC-001 and TC-002 pass on frozen candidate; accepted diff scope, candidate commit, logs.

## Execution requirements
Resolve exact writable paths against current baseline; check overlap with concurrent tasks; use independently admitted test harness. Work in isolated candidate. Provide structured outcome, evidence and unresolved issues. A work package is not marked complete simply because Codex exits successfully.

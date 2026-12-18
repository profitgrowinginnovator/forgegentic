---
{
  "schema_version": 1,
  "id": "WP-001",
  "type": "work_package",
  "title": "Bootstrap: freeze shared interfaces and independent tests",
  "revision": 1,
  "status": "proposed",
  "role": "ROLE-QA",
  "depends_on": [
    "WP-000"
  ],
  "implements": [
    "US-001",
    "US-002",
    "US-010",
    "US-013",
    "US-019"
  ],
  "components": [
    "COMP-001",
    "COMP-005",
    "COMP-006",
    "COMP-010"
  ],
  "priority": "P0"
}
---

# Bootstrap: freeze shared interfaces and independent tests

## Implementation
Use Stable to run a bounded QA/spec preparatory task. Pin JSON front-matter grammar and graph edge semantics, test fixtures and independent harness for artifact parser/index and mandate admission. Review/admit those tests externally before implementation. Use read-only source baseline for QA, write only assigned QA artifacts. Compile actual separate module candidates via external Rust harness/temporary copy; tests must fail before implementation. Keep fixture/runner outside developers’ scope.

## Exit gate
Frozen acceptance profile and fixtures with exact hashes; negative tests demonstrated; no implementation worker may edit them.

## Execution requirements
Resolve exact writable paths against current baseline; check overlap with concurrent tasks; use independently admitted test harness. Work in isolated candidate. Provide structured outcome, evidence and unresolved issues. A work package is not marked complete simply because Codex exits successfully.

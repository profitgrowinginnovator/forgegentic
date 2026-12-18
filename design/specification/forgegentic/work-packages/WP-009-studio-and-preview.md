---
{
  "schema_version": 1,
  "id": "WP-009",
  "type": "work_package",
  "title": "Studio control centre and actual generated preview",
  "revision": 1,
  "status": "proposed",
  "role": "ROLE-UX",
  "depends_on": [
    "WP-008"
  ],
  "implements": [
    "US-015",
    "US-016"
  ],
  "components": [
    "COMP-008",
    "COMP-005"
  ],
  "priority": "P1"
}
---

# Studio control centre and actual generated preview

## Implementation
Replace one-task studio-candidate execution path with project planner/runtime API. Display actual DAG, evidence, exception inbox and progress. Generate real preview (not special-cased checklist), sandbox and bind revision approval; allow requirements-only mode for non-UI improvements. Browser-driven verification.

## Exit gate
TC-015 and TC-016 pass; no manual path-to-task mapping for ordinary work.

## Execution requirements
Resolve exact writable paths against current baseline; check overlap with concurrent tasks; use independently admitted test harness. Work in isolated candidate. Provide structured outcome, evidence and unresolved issues. A work package is not marked complete simply because Codex exits successfully.

---
{
  "schema_version": 1,
  "id": "US-002",
  "type": "user_story",
  "title": "Queryable traceability graph",
  "revision": 1,
  "status": "proposed",
  "parent": "EP-001",
  "priority": "P0",
  "depends_on": [
    "US-001"
  ],
  "components": [
    "COMP-001"
  ],
  "acceptance_ids": [
    "AC-002-01",
    "AC-002-02"
  ]
}
---

# Queryable traceability graph

## User story
As an architect, I can follow requirement, test, component and dependency relationships in both directions.

## Acceptance criteria
- **AC-002-01** — Validate typed edges, existing references, parent type and dependency acyclicity; display inverse relationships derived, not manually duplicated.
- **AC-002-02** — Compute transitive impact deterministically with paths and reasons; distinguish required revalidation from suggested review and unrelated artifacts.

## Definition of done
Every mandatory criterion has independently verified evidence tied to this revision and the exact candidate/integrated commit. No hidden scope, unresolved critical failures, or unapproved changes to the test contract.

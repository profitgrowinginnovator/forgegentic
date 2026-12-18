---
{
  "schema_version": 1,
  "id": "US-006",
  "type": "user_story",
  "title": "Event-driven bounded scheduling",
  "revision": 1,
  "status": "proposed",
  "parent": "EP-003",
  "priority": "P0",
  "depends_on": [],
  "components": [
    "COMP-003",
    "COMP-007"
  ],
  "acceptance_ids": [
    "AC-006-01",
    "AC-006-02"
  ]
}
---

# Event-driven bounded scheduling

## User story
As operator, independent ready tasks start when capacity is available rather than waiting for the slowest batch.

## Acceptance criteria
- **AC-006-01** — Keep dependency checks and stable tie-break ordering; dependent task starts only from verified integrated prerequisite commit (or verified artifact, if declared).
- **AC-006-02** — Use per-run/global concurrency caps and reserve capacity transactionally; dispatch newly ready independent work when a slot frees.

## Definition of done
Every mandatory criterion has independently verified evidence tied to this revision and the exact candidate/integrated commit. No hidden scope, unresolved critical failures, or unapproved changes to the test contract.

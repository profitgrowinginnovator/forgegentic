---
{
  "schema_version": 1,
  "id": "US-012",
  "type": "user_story",
  "title": "Diagnostic repair loop",
  "revision": 1,
  "status": "proposed",
  "parent": "EP-004",
  "priority": "P0",
  "depends_on": [
    "US-007",
    "US-010",
    "US-011"
  ],
  "components": [
    "COMP-002",
    "COMP-003",
    "COMP-004",
    "COMP-005",
    "COMP-007"
  ],
  "acceptance_ids": [
    "AC-012-01",
    "AC-012-02"
  ]
}
---

# Diagnostic repair loop

## User story
As operator, failures do not require a human to write another prompt.

## Acceptance criteria
- **AC-012-01** — Classify infrastructure retry, test failure, merge conflict, invalid spec and policy denial; diagnostic role proposes bounded repair with failed IDs, exact logs/diff and baseline.
- **AC-012-02** — Retry fresh or repair frozen candidate according to policy; preserve previous attempt and do not change acceptance. Reassign or escalate at limit; never run indefinitely.

## Definition of done
Every mandatory criterion has independently verified evidence tied to this revision and the exact candidate/integrated commit. No hidden scope, unresolved critical failures, or unapproved changes to the test contract.

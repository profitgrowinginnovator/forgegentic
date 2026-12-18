---
{
  "schema_version": 1,
  "id": "US-003",
  "type": "user_story",
  "title": "Code and test traceability",
  "revision": 1,
  "status": "proposed",
  "parent": "EP-001",
  "priority": "P0",
  "depends_on": [
    "US-002"
  ],
  "components": [
    "COMP-001",
    "COMP-005"
  ],
  "acceptance_ids": [
    "AC-003-01",
    "AC-003-02"
  ]
}
---

# Code and test traceability

## User story
As QA, I can determine which committed code and actual test executions fulfil each requirement.

## Acceptance criteria
- **AC-003-01** — Record candidate and integrated commit, artifact revision/hash, code path/symbol, test case ID and executable test selector; proposed mappings are not proof.
- **AC-003-02** — Report mandatory criteria without current passing evidence and invalidate stale evidence on impacted artifact/code/test changes; no green coverage metric from agent declarations.

## Definition of done
Every mandatory criterion has independently verified evidence tied to this revision and the exact candidate/integrated commit. No hidden scope, unresolved critical failures, or unapproved changes to the test contract.

---
{
  "schema_version": 1,
  "id": "US-010",
  "type": "user_story",
  "title": "Independent acceptance contracts",
  "revision": 1,
  "status": "proposed",
  "parent": "EP-004",
  "priority": "P0",
  "depends_on": [
    "US-001"
  ],
  "components": [
    "COMP-005",
    "COMP-001",
    "COMP-006"
  ],
  "acceptance_ids": [
    "AC-010-01",
    "AC-010-02"
  ]
}
---

# Independent acceptance contracts

## User story
As QA, I can define test cases from requirements before developers implement them.

## Acceptance criteria
- **AC-010-01** — Each mandatory criterion maps to a test case or explicit permitted manual gate with expected result, setup, fixture and evidence format.
- **AC-010-02** — Freeze checks, test source and profile hashes outside implementation scope before launch; developer cannot weaken requirements, tests or verifier. New dependencies/test changes require reviewed revision.

## Definition of done
Every mandatory criterion has independently verified evidence tied to this revision and the exact candidate/integrated commit. No hidden scope, unresolved critical failures, or unapproved changes to the test contract.

---
{
  "schema_version": 1,
  "id": "US-005",
  "type": "user_story",
  "title": "Specialised engineering team",
  "revision": 1,
  "status": "proposed",
  "parent": "EP-002",
  "priority": "P0",
  "depends_on": [
    "US-004"
  ],
  "components": [
    "COMP-002",
    "COMP-003",
    "COMP-004",
    "COMP-005"
  ],
  "acceptance_ids": [
    "AC-005-01",
    "AC-005-02"
  ]
}
---

# Specialised engineering team

## User story
As a product owner, Forgegentic assigns different product, design, architecture, planning, developer, QA and reviewer roles.

## Acceptance criteria
- **AC-005-01** — Build a pinned role contract with inputs, structured output, permitted tools/scopes and role/version recorded on attempts.
- **AC-005-02** — At least two independent implementation tasks execute concurrently; QA authors or reviews test contract before development and separate verifier runs it after implementation.

## Definition of done
Every mandatory criterion has independently verified evidence tied to this revision and the exact candidate/integrated commit. No hidden scope, unresolved critical failures, or unapproved changes to the test contract.

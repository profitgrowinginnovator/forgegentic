---
{
  "schema_version": 1,
  "id": "US-004",
  "type": "user_story",
  "title": "Change-driven plan generation",
  "revision": 1,
  "status": "proposed",
  "parent": "EP-002",
  "priority": "P0",
  "depends_on": [
    "US-002"
  ],
  "components": [
    "COMP-001",
    "COMP-002",
    "COMP-006"
  ],
  "acceptance_ids": [
    "AC-004-01",
    "AC-004-02"
  ]
}
---

# Change-driven plan generation

## User story
As a product owner, a change triggers only relevant work and tests, with unrelated features protected.

## Acceptance criteria
- **AC-004-01** — A proposed change set captures old/new spec hashes, impact paths, affected criteria, scope and explicit unresolved product questions.
- **AC-004-02** — Planner returns structured DAG using affected artifact IDs; validates known roles, disjoint concurrent writable scopes, dependency references, budget and required verifier. Reject invalid plans before worker dispatch.

## Definition of done
Every mandatory criterion has independently verified evidence tied to this revision and the exact candidate/integrated commit. No hidden scope, unresolved critical failures, or unapproved changes to the test contract.

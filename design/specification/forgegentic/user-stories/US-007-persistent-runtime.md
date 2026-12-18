---
{
  "schema_version": 1,
  "id": "US-007",
  "type": "user_story",
  "title": "Durable lifecycle and no IDE dependency",
  "revision": 1,
  "status": "proposed",
  "parent": "EP-003",
  "priority": "P0",
  "depends_on": [
    "US-006"
  ],
  "components": [
    "COMP-003",
    "COMP-008"
  ],
  "acceptance_ids": [
    "AC-007-01",
    "AC-007-02"
  ]
}
---

# Durable lifecycle and no IDE dependency

## User story
As operator, progress continues without browser/IDE and survives service restart.

## Acceptance criteria
- **AC-007-01** — Persist run, tasks, attempts, state transitions and artifact pointers; distinguish waiting, blocked, failed, cancelled, verified, integrated and complete; no false success.
- **AC-007-02** — Reconcile child process/lease and durable results after abrupt restart; recover once, not duplicate publication or task dispatch. Studio is client/projection, not scheduler.

## Definition of done
Every mandatory criterion has independently verified evidence tied to this revision and the exact candidate/integrated commit. No hidden scope, unresolved critical failures, or unapproved changes to the test contract.

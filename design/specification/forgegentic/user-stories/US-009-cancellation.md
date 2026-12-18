---
{
  "schema_version": 1,
  "id": "US-009",
  "type": "user_story",
  "title": "End-to-end cancellation and budgets",
  "revision": 1,
  "status": "proposed",
  "parent": "EP-003",
  "priority": "P0",
  "depends_on": [
    "US-007",
    "US-008"
  ],
  "components": [
    "COMP-003",
    "COMP-004",
    "COMP-006",
    "COMP-007",
    "COMP-009"
  ],
  "acceptance_ids": [
    "AC-009-01",
    "AC-009-02"
  ]
}
---

# End-to-end cancellation and budgets

## User story
As operator, stopping or superseding an idea stops its workers and prevents publication.

## Acceptance criteria
- **AC-009-01** — Propagate cancellation to all discovery, design, QA, implementation, repair, integration and deployment tasks; revoke queued work, terminate owned processes, preserve evidence.
- **AC-009-02** — Enforce elapsed time, attempts, concurrency and aggregate worker-minute budgets; report token/cost only when measurable, and stop or reserve conservatively where hard limits unavailable.

## Definition of done
Every mandatory criterion has independently verified evidence tied to this revision and the exact candidate/integrated commit. No hidden scope, unresolved critical failures, or unapproved changes to the test contract.

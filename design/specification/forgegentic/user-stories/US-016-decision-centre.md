---
{
  "schema_version": 1,
  "id": "US-016",
  "type": "user_story",
  "title": "Delivery dashboard and exception inbox",
  "revision": 1,
  "status": "proposed",
  "parent": "EP-006",
  "priority": "P0",
  "depends_on": [
    "US-007",
    "US-013"
  ],
  "components": [
    "COMP-008",
    "COMP-003",
    "COMP-001"
  ],
  "acceptance_ids": [
    "AC-016-01",
    "AC-016-02"
  ]
}
---

# Delivery dashboard and exception inbox

## User story
As owner, I see verified outcome, progress, blockers and decisions without watching terminal sessions.

## Acceptance criteria
- **AC-016-01** — Show task graph, role/attempt, last event, tests and traces, budget, artifact preview, branch/commit and honest waiting/failed state.
- **AC-016-02** — Expose start/pause/cancel/resume and exceptional decisions; no manual scope entry for routine planned work or mandatory refresh clicks. Use polling/event stream from durable engine; reload restores state.

## Definition of done
Every mandatory criterion has independently verified evidence tied to this revision and the exact candidate/integrated commit. No hidden scope, unresolved critical failures, or unapproved changes to the test contract.

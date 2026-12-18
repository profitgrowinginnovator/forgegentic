---
{
  "schema_version": 1,
  "id": "US-020",
  "type": "user_story",
  "title": "Independent self-hosting promotion and benchmark",
  "revision": 1,
  "status": "proposed",
  "parent": "EP-008",
  "priority": "P0",
  "depends_on": [
    "US-012",
    "US-016",
    "US-019"
  ],
  "components": [
    "COMP-010",
    "COMP-009",
    "COMP-005",
    "COMP-006"
  ],
  "acceptance_ids": [
    "AC-020-01",
    "AC-020-02"
  ]
}
---

# Independent self-hosting promotion and benchmark

## User story
As owner, I can promote a tested Next version only with reproducible evidence and compare it to IDE-led delivery.

## Acceptance criteria
- **AC-020-01** — Run Next in isolated side-by-side environment and deliver a second scoped change through its own workflow; trusted stable controller verifies exact accepted artifact and integration evidence.
- **AC-020-02** — Record task outcomes, human-active minutes, elapsed time, repair rate, model usage where available and fixed workload; explicitly approve stable promotion, preserve rollback.

## Definition of done
Every mandatory criterion has independently verified evidence tied to this revision and the exact candidate/integrated commit. No hidden scope, unresolved critical failures, or unapproved changes to the test contract.

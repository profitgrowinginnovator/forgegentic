---
{
  "schema_version": 1,
  "id": "US-019",
  "type": "user_story",
  "title": "Bootstrap self-development using stable",
  "revision": 1,
  "status": "proposed",
  "parent": "EP-008",
  "priority": "P0",
  "depends_on": [
    "US-005",
    "US-010",
    "US-013",
    "US-014"
  ],
  "components": [
    "COMP-010",
    "COMP-002",
    "COMP-003",
    "COMP-005",
    "COMP-007"
  ],
  "acceptance_ids": [
    "AC-019-01",
    "AC-019-02"
  ]
}
---

# Bootstrap self-development using stable

## User story
As maintainer, Forgegentic builds its own next revision without relying on IDE coordination.

## Acceptance criteria
- **AC-019-01** — Pin stable executable, source SHA and evidence directory outside workers; prepare real scoped self-build plan and trusted QA acceptance.
- **AC-019-02** — Run at least two overlapping independent real Codex implementation workers on Forgegentic Next, integrate accepted changes; demonstrate actual working feature. Stable and protected refs unchanged.

## Definition of done
Every mandatory criterion has independently verified evidence tied to this revision and the exact candidate/integrated commit. No hidden scope, unresolved critical failures, or unapproved changes to the test contract.

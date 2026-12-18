---
{
  "schema_version": 1,
  "id": "US-014",
  "type": "user_story",
  "title": "Serialized autonomous integration",
  "revision": 1,
  "status": "proposed",
  "parent": "EP-005",
  "priority": "P0",
  "depends_on": [
    "US-011",
    "US-013"
  ],
  "components": [
    "COMP-007",
    "COMP-005",
    "COMP-006",
    "COMP-003"
  ],
  "acceptance_ids": [
    "AC-014-01",
    "AC-014-02"
  ]
}
---

# Serialized autonomous integration

## User story
As maintainer, independently accepted work integrates automatically into the scoped Next branch.

## Acceptance criteria
- **AC-014-01** — Serialize publication per repository/ref; verify scope, expected branch head, mandate, candidate and merged tree before CAS. If head moves, revalidate/retest inside same mandate; conflict creates repair task.
- **AC-014-02** — Aggregate all verified tasks into one candidate history; recovery is idempotent. Default/protected ref and remote PR publication require separate explicit permission.

## Definition of done
Every mandatory criterion has independently verified evidence tied to this revision and the exact candidate/integrated commit. No hidden scope, unresolved critical failures, or unapproved changes to the test contract.

---
{
  "schema_version": 1,
  "id": "US-018",
  "type": "user_story",
  "title": "Health and incident-driven evolution",
  "revision": 1,
  "status": "proposed",
  "parent": "EP-007",
  "priority": "P2",
  "depends_on": [
    "US-017"
  ],
  "components": [
    "COMP-009",
    "COMP-003",
    "COMP-001"
  ],
  "acceptance_ids": [
    "AC-018-01",
    "AC-018-02"
  ]
}
---

# Health and incident-driven evolution

## User story
As operator, a health failure automatically generates a bounded repair item.

## Acceptance criteria
- **AC-018-01** — Persist scheduled health observations, incident identity and dedup; distinguish unavailable monitoring from unhealthy application.
- **AC-018-02** — Under explicit policy, rollback to known healthy asset or propose repair linked to spec/test/release; independent re-verification required.

## Definition of done
Every mandatory criterion has independently verified evidence tied to this revision and the exact candidate/integrated commit. No hidden scope, unresolved critical failures, or unapproved changes to the test contract.

---
{
  "schema_version": 1,
  "id": "US-015",
  "type": "user_story",
  "title": "Real generated preview artifact",
  "revision": 1,
  "status": "proposed",
  "parent": "EP-006",
  "priority": "P1",
  "depends_on": [
    "US-004",
    "US-010"
  ],
  "components": [
    "COMP-008",
    "COMP-005",
    "COMP-002"
  ],
  "acceptance_ids": [
    "AC-015-01",
    "AC-015-02"
  ]
}
---

# Real generated preview artifact

## User story
As product owner, I review an interactive prototype of the proposed solution, not a checklist of requirements.

## Acceptance criteria
- **AC-015-01** — UX role generates isolated, version-bound preview with synthetic data, runnable user journeys and static artifact digest; API-only use case has executable API/workflow demo.
- **AC-015-02** — Approval binds exact artifact and spec revision; capture screenshots/browser checks, reject changed artifact. No unrestricted execution or production credentials.

## Definition of done
Every mandatory criterion has independently verified evidence tied to this revision and the exact candidate/integrated commit. No hidden scope, unresolved critical failures, or unapproved changes to the test contract.

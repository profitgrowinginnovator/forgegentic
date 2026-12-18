---
{
  "schema_version": 1,
  "id": "US-017",
  "type": "user_story",
  "title": "Verified release and preview deployment",
  "revision": 1,
  "status": "proposed",
  "parent": "EP-007",
  "priority": "P1",
  "depends_on": [
    "US-011",
    "US-014"
  ],
  "components": [
    "COMP-009",
    "COMP-005",
    "COMP-006",
    "COMP-007"
  ],
  "acceptance_ids": [
    "AC-017-01",
    "AC-017-02"
  ]
}
---

# Verified release and preview deployment

## User story
As owner, the integrated commit produces a running verified test environment automatically.

## Acceptance criteria
- **AC-017-01** — Build immutable artifact from exact accepted commit; record provenance and digest; launch only permitted disposable local candidate with isolation and no secrets by default.
- **AC-017-02** — Run product-specific acceptance in deployed environment, record evidence and expose preview; failure retains prior healthy release and creates repair or incident.

## Definition of done
Every mandatory criterion has independently verified evidence tied to this revision and the exact candidate/integrated commit. No hidden scope, unresolved critical failures, or unapproved changes to the test contract.

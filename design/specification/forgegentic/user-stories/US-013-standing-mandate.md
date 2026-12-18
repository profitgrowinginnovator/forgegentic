---
{
  "schema_version": 1,
  "id": "US-013",
  "type": "user_story",
  "title": "Scoped engineering mandate",
  "revision": 1,
  "status": "proposed",
  "parent": "EP-005",
  "priority": "P0",
  "depends_on": [
    "US-004"
  ],
  "components": [
    "COMP-006",
    "COMP-003",
    "COMP-007"
  ],
  "acceptance_ids": [
    "AC-013-01",
    "AC-013-02"
  ]
}
---

# Scoped engineering mandate

## User story
As owner, I approve a bounded outcome once instead of approving each routine candidate.

## Acceptance criteria
- **AC-013-01** — Mandate binds owner decision, repo identity, baseline/ref, spec revision, scope, trusted verifier, role capabilities, destination, budgets, expiry and revocation.
- **AC-013-02** — Validate on plan admission, dispatch and commit/deploy publication; no implicit privilege to modify policy, secrets, stable binary, trusted acceptance or protected ref.

## Definition of done
Every mandatory criterion has independently verified evidence tied to this revision and the exact candidate/integrated commit. No hidden scope, unresolved critical failures, or unapproved changes to the test contract.

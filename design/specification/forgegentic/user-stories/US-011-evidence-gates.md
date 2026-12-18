---
{
  "schema_version": 1,
  "id": "US-011",
  "type": "user_story",
  "title": "Evidence-based acceptance and coverage",
  "revision": 1,
  "status": "proposed",
  "parent": "EP-004",
  "priority": "P0",
  "depends_on": [
    "US-003",
    "US-010"
  ],
  "components": [
    "COMP-005",
    "COMP-007"
  ],
  "acceptance_ids": [
    "AC-011-01",
    "AC-011-02"
  ]
}
---

# Evidence-based acceptance and coverage

## User story
As product owner, I know what was tested, how and against which committed tree.

## Acceptance criteria
- **AC-011-01** — Validate scope and frozen candidate; independently execute trusted checks with timeout, isolated privileges and recorded inputs/outputs and explicit verdict.
- **AC-011-02** — Re-run relevant acceptance and full agreed regression at merged commit; only all mandatory passing criteria plus policy allow completion; failures remain visible.

## Definition of done
Every mandatory criterion has independently verified evidence tied to this revision and the exact candidate/integrated commit. No hidden scope, unresolved critical failures, or unapproved changes to the test contract.

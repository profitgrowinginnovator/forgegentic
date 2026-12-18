---
{
  "schema_version": 1,
  "id": "COMP-007",
  "type": "component",
  "title": "Integration and publication",
  "revision": 1,
  "status": "proposed",
  "parent": "VIS-001"
}
---

# Integration and publication

## Responsibility
Serialized per destination; freeze tree, verify candidate and combined tree, CAS update, journal crash recovery, aggregate candidate PR.

## Source mapping candidates
engine/src/integration.rs; engine/src/cli/draft_pr.rs (existing)

The proposed paths are not claims that code already exists. A task must bind verified actual files/symbols and a commit to evidence after integration.

---
{
  "schema_version": 1,
  "id": "ADR-004",
  "type": "architecture_decision",
  "title": "Standing mandate plus serialized integration",
  "revision": 1,
  "status": "proposed",
  "addresses": [
    "US-013",
    "US-014",
    "US-019"
  ],
  "priority": "P0"
}
---

# Standing mandate plus serialized integration

## Decision
Policy binds exact spec, repository, allowed ref/scopes, budgets, verifier, expiry and exceptional actions. Validate again around publication. Integration is serialized and uses expected-head CAS plus recomputation of merged evidence.

## Guardrails and trade-offs
No routine per-task approval inside mandate; no automatic default branch, remote publication or stable promotion. Revalidate changed head with same valid authority; conflict goes to repair.

## Status
Proposed for owner approval as part of the engineering mandate. Amend by new reviewed revision, not by silently editing accepted evidence.

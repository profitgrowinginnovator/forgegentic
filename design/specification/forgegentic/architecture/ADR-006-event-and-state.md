---
{
  "schema_version": 1,
  "id": "ADR-006",
  "type": "architecture_decision",
  "title": "One authoritative delivery state and audit trail",
  "revision": 1,
  "status": "proposed",
  "addresses": [
    "US-006",
    "US-007",
    "US-009",
    "US-016"
  ],
  "priority": "P0"
}
---

# One authoritative delivery state and audit trail

## Decision
Use existing SQLite durable scheduler as migration starting point. Add transactional run/task/attempt state with events, explicit waiting/blocked states, locks and reconciliation; projections for Studio. Use file artifacts keyed by immutable digest.

## Guardrails and trade-offs
Do not depend on browser polling to progress. Postgres can later implement equivalent store semantics; no distributed queue requirement for first local proof.

## Status
Proposed for owner approval as part of the engineering mandate. Amend by new reviewed revision, not by silently editing accepted evidence.

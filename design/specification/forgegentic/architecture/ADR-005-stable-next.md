---
{
  "schema_version": 1,
  "id": "ADR-005",
  "type": "architecture_decision",
  "title": "Separate Stable from Next",
  "revision": 1,
  "status": "proposed",
  "addresses": [
    "US-019",
    "US-020"
  ],
  "priority": "P0"
}
---

# Separate Stable from Next

## Decision
Current verified stable release runs initial real self-build. Next runs separately on dedicated branch, ports, db/state, temporary artifacts. Independent stable verifier controls release gate.

## Guardrails and trade-offs
No self-approval, no worker-writing stable binaries or trusted test harnesses, no unrestricted credentials; keep last known good version and explicit promotion/rollback.

## Status
Proposed for owner approval as part of the engineering mandate. Amend by new reviewed revision, not by silently editing accepted evidence.

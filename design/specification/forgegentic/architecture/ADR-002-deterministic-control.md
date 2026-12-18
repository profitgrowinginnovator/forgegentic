---
{
  "schema_version": 1,
  "id": "ADR-002",
  "type": "architecture_decision",
  "title": "Deterministic control plane, bounded roles",
  "revision": 1,
  "status": "proposed",
  "addresses": [
    "US-004",
    "US-005",
    "US-006",
    "US-007",
    "US-008",
    "US-009"
  ],
  "priority": "P0"
}
---

# Deterministic control plane, bounded roles

## Decision
Rust engine owns task admission, state, deterministic dependency checks, bounded dispatch, cancellation, budgets and publication; AI proposes specs, plans, diagnoses and code. Adapter abstracts Codex; existing CLI first; app-server later after validation.

## Guardrails and trade-offs
No agent can mark its own task delivered or elevate authority. Keep Node/React for Studio; do not rewrite all UI/backend in one PR.

## Status
Proposed for owner approval as part of the engineering mandate. Amend by new reviewed revision, not by silently editing accepted evidence.

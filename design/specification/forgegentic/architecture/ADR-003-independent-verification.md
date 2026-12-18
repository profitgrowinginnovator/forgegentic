---
{
  "schema_version": 1,
  "id": "ADR-003",
  "type": "architecture_decision",
  "title": "Acceptance tests outside developer authority",
  "revision": 1,
  "status": "proposed",
  "addresses": [
    "US-003",
    "US-010",
    "US-011",
    "US-012"
  ],
  "priority": "P0"
}
---

# Acceptance tests outside developer authority

## Decision
QA generates tests from ID-addressable criteria; trusted operator or policy admits and freezes executable checks before implementation. Use hermetic verification of frozen commits, retain verdict, digests and logs. Candidate code and candidate-owned tests can be untrusted.

## Guardrails and trade-offs
Existing scope/freeze/Docker verifier features are reused. Green formatting or unit tests are insufficient: mandatory product acceptance and agreed regression must pass.

## Status
Proposed for owner approval as part of the engineering mandate. Amend by new reviewed revision, not by silently editing accepted evidence.

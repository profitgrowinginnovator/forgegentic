---
{
  "schema_version": 1,
  "id": "COMP-005",
  "type": "component",
  "title": "Verification and evidence",
  "revision": 1,
  "status": "proposed",
  "parent": "VIS-001"
}
---

# Verification and evidence

## Responsibility
Trust boundary for frozen tests, profile, checks, results, coverage and attestation. Test logic may be proposed by QA but trusted only after independent admission.

## Source mapping candidates
engine/src/integration.rs; engine/src/cli/verifier_profile.rs (existing); engine/src/verification/** (proposed)

The proposed paths are not claims that code already exists. A task must bind verified actual files/symbols and a commit to evidence after integration.

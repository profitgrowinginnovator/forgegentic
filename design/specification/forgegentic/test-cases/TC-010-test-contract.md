---
{
  "schema_version": 1,
  "id": "TC-010",
  "type": "test_case",
  "title": "Acceptance: Independent acceptance contracts",
  "revision": 1,
  "status": "proposed",
  "verifies": [
    "US-010"
  ],
  "criteria": [
    "AC-010-01",
    "AC-010-02"
  ],
  "components": [
    "COMP-005",
    "COMP-001",
    "COMP-006"
  ],
  "priority": "P0"
}
---

# Acceptance: Independent acceptance contracts

## Setup
Freeze this test specification and its executable harness outside developer write scope; use a disposable checkout/test environment and pinned baseline. QA supplies deterministic fixtures and records exact toolchain/profile. For real-agent claims, run the real configured adapter; doubles alone are not proof.

## Scenario and expected outcome
QA creates an independent failure-before-fix test. Developer modifies own test to pass or attempts to edit trusted test/fixture; external verifier still rejects. Accepted implementation passes exact frozen tests.

## Evidence to retain
- Exact test case and criterion IDs; spec revision and SHA-256.
- Candidate/integrated commit, test harness hash, invocation, immutable profile or fixture digest.
- Start/end time, exit status, assertions and logs; screenshots or browser trace if relevant.
- Independent verifier identity, result, and reason for any explicitly authorised manual check.

## Negative rule
Any missing evidence, tampered fixture, disallowed effect, skipped mandatory assertion or unexpected result fails the corresponding criterion. An agent's final answer is not an oracle. These are test specifications; executable harnesses must be implemented and admitted before the related engineering work can be accepted.

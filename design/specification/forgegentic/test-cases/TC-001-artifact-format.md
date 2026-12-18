---
{
  "schema_version": 1,
  "id": "TC-001",
  "type": "test_case",
  "title": "Acceptance: Versioned specification artifacts",
  "revision": 1,
  "status": "proposed",
  "verifies": [
    "US-001"
  ],
  "criteria": [
    "AC-001-01",
    "AC-001-02"
  ],
  "components": [
    "COMP-001"
  ],
  "priority": "P0"
}
---

# Acceptance: Versioned specification artifacts

## Setup
Freeze this test specification and its executable harness outside developer write scope; use a disposable checkout/test environment and pinned baseline. QA supplies deterministic fixtures and records exact toolchain/profile. For real-agent claims, run the real configured adapter; doubles alone are not proof.

## Scenario and expected outcome
Create a valid artifact, rename it without changing ID, then submit duplicate, malformed and path-escaping artifacts. Assert valid graph preserved, errors identify files and no traversal occurs.

## Evidence to retain
- Exact test case and criterion IDs; spec revision and SHA-256.
- Candidate/integrated commit, test harness hash, invocation, immutable profile or fixture digest.
- Start/end time, exit status, assertions and logs; screenshots or browser trace if relevant.
- Independent verifier identity, result, and reason for any explicitly authorised manual check.

## Negative rule
Any missing evidence, tampered fixture, disallowed effect, skipped mandatory assertion or unexpected result fails the corresponding criterion. An agent's final answer is not an oracle. These are test specifications; executable harnesses must be implemented and admitted before the related engineering work can be accepted.

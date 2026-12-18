---
{
  "schema_version": 1,
  "id": "TC-007",
  "type": "test_case",
  "title": "Acceptance: Durable lifecycle and no IDE dependency",
  "revision": 1,
  "status": "proposed",
  "verifies": [
    "US-007"
  ],
  "criteria": [
    "AC-007-01",
    "AC-007-02"
  ],
  "components": [
    "COMP-003",
    "COMP-008"
  ],
  "priority": "P0"
}
---

# Acceptance: Durable lifecycle and no IDE dependency

## Setup
Freeze this test specification and its executable harness outside developer write scope; use a disposable checkout/test environment and pinned baseline. QA supplies deterministic fixtures and records exact toolchain/profile. For real-agent claims, run the real configured adapter; doubles alone are not proof.

## Scenario and expected outcome
Close Studio and restart controller mid-run. Work remains discoverable; surviving attempt or retry reconciles; no duplicate terminal events or branch updates.

## Evidence to retain
- Exact test case and criterion IDs; spec revision and SHA-256.
- Candidate/integrated commit, test harness hash, invocation, immutable profile or fixture digest.
- Start/end time, exit status, assertions and logs; screenshots or browser trace if relevant.
- Independent verifier identity, result, and reason for any explicitly authorised manual check.

## Negative rule
Any missing evidence, tampered fixture, disallowed effect, skipped mandatory assertion or unexpected result fails the corresponding criterion. An agent's final answer is not an oracle. These are test specifications; executable harnesses must be implemented and admitted before the related engineering work can be accepted.

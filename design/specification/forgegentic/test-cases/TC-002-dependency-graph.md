---
{
  "schema_version": 1,
  "id": "TC-002",
  "type": "test_case",
  "title": "Acceptance: Queryable traceability graph",
  "revision": 1,
  "status": "proposed",
  "verifies": [
    "US-002"
  ],
  "criteria": [
    "AC-002-01",
    "AC-002-02"
  ],
  "components": [
    "COMP-001"
  ],
  "priority": "P0"
}
---

# Acceptance: Queryable traceability graph

## Setup
Freeze this test specification and its executable harness outside developer write scope; use a disposable checkout/test environment and pinned baseline. QA supplies deterministic fixtures and records exact toolchain/profile. For real-agent claims, run the real configured adapter; doubles alone are not proof.

## Scenario and expected outcome
Fixture has story A depending on story B, test covering A, and unrelated story C. Change B; A and its test are impacted with reasons, C excluded. Reject unknown reference, invalid edge and cycle.

## Evidence to retain
- Exact test case and criterion IDs; spec revision and SHA-256.
- Candidate/integrated commit, test harness hash, invocation, immutable profile or fixture digest.
- Start/end time, exit status, assertions and logs; screenshots or browser trace if relevant.
- Independent verifier identity, result, and reason for any explicitly authorised manual check.

## Negative rule
Any missing evidence, tampered fixture, disallowed effect, skipped mandatory assertion or unexpected result fails the corresponding criterion. An agent's final answer is not an oracle. These are test specifications; executable harnesses must be implemented and admitted before the related engineering work can be accepted.

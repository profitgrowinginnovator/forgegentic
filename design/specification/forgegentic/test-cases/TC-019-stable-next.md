---
{
  "schema_version": 1,
  "id": "TC-019",
  "type": "test_case",
  "title": "Acceptance: Bootstrap self-development using stable",
  "revision": 1,
  "status": "proposed",
  "verifies": [
    "US-019"
  ],
  "criteria": [
    "AC-019-01",
    "AC-019-02"
  ],
  "components": [
    "COMP-010",
    "COMP-002",
    "COMP-003",
    "COMP-005",
    "COMP-007"
  ],
  "priority": "P0"
}
---

# Acceptance: Bootstrap self-development using stable

## Setup
Freeze this test specification and its executable harness outside developer write scope; use a disposable checkout/test environment and pinned baseline. QA supplies deterministic fixtures and records exact toolchain/profile. For real-agent claims, run the real configured adapter; doubles alone are not proof.

## Scenario and expected outcome
Record stable digest, repository base and approved mandate; run real two-worker build; compare accepted candidate and integrated test evidence. Check stable digest/ref unchanged and feature behaviour in Next.

## Evidence to retain
- Exact test case and criterion IDs; spec revision and SHA-256.
- Candidate/integrated commit, test harness hash, invocation, immutable profile or fixture digest.
- Start/end time, exit status, assertions and logs; screenshots or browser trace if relevant.
- Independent verifier identity, result, and reason for any explicitly authorised manual check.

## Negative rule
Any missing evidence, tampered fixture, disallowed effect, skipped mandatory assertion or unexpected result fails the corresponding criterion. An agent's final answer is not an oracle. These are test specifications; executable harnesses must be implemented and admitted before the related engineering work can be accepted.

---
{
  "schema_version": 1,
  "id": "TC-016",
  "type": "test_case",
  "title": "Acceptance: Delivery dashboard and exception inbox",
  "revision": 1,
  "status": "proposed",
  "verifies": [
    "US-016"
  ],
  "criteria": [
    "AC-016-01",
    "AC-016-02"
  ],
  "components": [
    "COMP-008",
    "COMP-003",
    "COMP-001"
  ],
  "priority": "P0"
}
---

# Acceptance: Delivery dashboard and exception inbox

## Setup
Freeze this test specification and its executable harness outside developer write scope; use a disposable checkout/test environment and pinned baseline. QA supplies deterministic fixtures and records exact toolchain/profile. For real-agent claims, run the real configured adapter; doubles alone are not proof.

## Scenario and expected outcome
Start approved plan, reload and close/open Studio; see live status and test results. A simulated decision appears with exact reason/evidence; approve or reject within mandate policy.

## Evidence to retain
- Exact test case and criterion IDs; spec revision and SHA-256.
- Candidate/integrated commit, test harness hash, invocation, immutable profile or fixture digest.
- Start/end time, exit status, assertions and logs; screenshots or browser trace if relevant.
- Independent verifier identity, result, and reason for any explicitly authorised manual check.

## Negative rule
Any missing evidence, tampered fixture, disallowed effect, skipped mandatory assertion or unexpected result fails the corresponding criterion. An agent's final answer is not an oracle. These are test specifications; executable harnesses must be implemented and admitted before the related engineering work can be accepted.

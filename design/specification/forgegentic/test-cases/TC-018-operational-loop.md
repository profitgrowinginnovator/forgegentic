---
{
  "schema_version": 1,
  "id": "TC-018",
  "type": "test_case",
  "title": "Acceptance: Health and incident-driven evolution",
  "revision": 1,
  "status": "proposed",
  "verifies": [
    "US-018"
  ],
  "criteria": [
    "AC-018-01",
    "AC-018-02"
  ],
  "components": [
    "COMP-009",
    "COMP-003",
    "COMP-001"
  ],
  "priority": "P2"
}
---

# Acceptance: Health and incident-driven evolution

## Setup
Freeze this test specification and its executable harness outside developer write scope; use a disposable checkout/test environment and pinned baseline. QA supplies deterministic fixtures and records exact toolchain/profile. For real-agent claims, run the real configured adapter; doubles alone are not proof.

## Scenario and expected outcome
Stop candidate container in disposable environment; repeated failed observations yield one incident, linked task, and recovery evidence or clear escalation; no unrelated container action.

## Evidence to retain
- Exact test case and criterion IDs; spec revision and SHA-256.
- Candidate/integrated commit, test harness hash, invocation, immutable profile or fixture digest.
- Start/end time, exit status, assertions and logs; screenshots or browser trace if relevant.
- Independent verifier identity, result, and reason for any explicitly authorised manual check.

## Negative rule
Any missing evidence, tampered fixture, disallowed effect, skipped mandatory assertion or unexpected result fails the corresponding criterion. An agent's final answer is not an oracle. These are test specifications; executable harnesses must be implemented and admitted before the related engineering work can be accepted.

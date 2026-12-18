---
{
  "schema_version": 1,
  "id": "TC-008",
  "type": "test_case",
  "title": "Acceptance: Interchangeable Codex execution adapter",
  "revision": 1,
  "status": "proposed",
  "verifies": [
    "US-008"
  ],
  "criteria": [
    "AC-008-01",
    "AC-008-02"
  ],
  "components": [
    "COMP-004",
    "COMP-003"
  ],
  "priority": "P0"
}
---

# Acceptance: Interchangeable Codex execution adapter

## Setup
Freeze this test specification and its executable harness outside developer write scope; use a disposable checkout/test environment and pinned baseline. QA supplies deterministic fixtures and records exact toolchain/profile. For real-agent claims, run the real configured adapter; doubles alone are not proof.

## Scenario and expected outcome
Use deterministic fake adapter for timeout/crash/cancel, then real Codex smoke. Confirm process group cleanup, preserved logs, scope policy and no completion from a successful exit alone.

## Evidence to retain
- Exact test case and criterion IDs; spec revision and SHA-256.
- Candidate/integrated commit, test harness hash, invocation, immutable profile or fixture digest.
- Start/end time, exit status, assertions and logs; screenshots or browser trace if relevant.
- Independent verifier identity, result, and reason for any explicitly authorised manual check.

## Negative rule
Any missing evidence, tampered fixture, disallowed effect, skipped mandatory assertion or unexpected result fails the corresponding criterion. An agent's final answer is not an oracle. These are test specifications; executable harnesses must be implemented and admitted before the related engineering work can be accepted.

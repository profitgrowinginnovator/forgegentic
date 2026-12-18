---
{
  "schema_version": 1,
  "id": "US-008",
  "type": "user_story",
  "title": "Interchangeable Codex execution adapter",
  "revision": 1,
  "status": "proposed",
  "parent": "EP-003",
  "priority": "P0",
  "depends_on": [],
  "components": [
    "COMP-004",
    "COMP-003"
  ],
  "acceptance_ids": [
    "AC-008-01",
    "AC-008-02"
  ]
}
---

# Interchangeable Codex execution adapter

## User story
As maintainer, I can replace agent engine without rewriting scheduling.

## Acceptance criteria
- **AC-008-01** — Existing codex exec runs with bounded time, isolated writable scope, denied approvals/network by default, structured event stream and separate process outcome.
- **AC-008-02** — Record cancellation, timeout and provider error explicitly; resume when adapter supports it, otherwise restart from durable artifacts. No assumptions that completion equals acceptance.

## Definition of done
Every mandatory criterion has independently verified evidence tied to this revision and the exact candidate/integrated commit. No hidden scope, unresolved critical failures, or unapproved changes to the test contract.

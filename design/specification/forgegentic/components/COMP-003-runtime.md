---
{
  "schema_version": 1,
  "id": "COMP-003",
  "type": "component",
  "title": "Delivery runtime and scheduler",
  "revision": 1,
  "status": "proposed",
  "parent": "VIS-001"
}
---

# Delivery runtime and scheduler

## Responsibility
Durable task/attempt states, dispatch, resource limits, dependency admission, lease reconciliation and global cancellation.

## Source mapping candidates
engine/src/orchestrator.rs (existing); engine/src/delivery/** (proposed)

The proposed paths are not claims that code already exists. A task must bind verified actual files/symbols and a commit to evidence after integration.

---
{
  "schema_version": 1,
  "id": "WP-005",
  "type": "work_package",
  "title": "Autonomous local integration and standing mandate",
  "revision": 1,
  "status": "proposed",
  "role": "ROLE-INTEG",
  "depends_on": [
    "WP-004"
  ],
  "implements": [
    "US-013",
    "US-014"
  ],
  "components": [
    "COMP-006",
    "COMP-007",
    "COMP-005"
  ],
  "priority": "P0"
}
---

# Autonomous local integration and standing mandate

## Implementation
Wire mandate checks into admission, dispatch, publish; extend existing process_promotions to authorize only routine local Next work. Serialize merge and use existing freeze, scope, merged checks and CAS. Revalidation on head movement, repair for conflicts; explicit remote/stable gates. No removal of old approval mode until regression passes.

## Exit gate
TC-013 and TC-014 end-to-end independently pass incl revocation, stale head, conflict, failed merged verification, recovery.

## Execution requirements
Resolve exact writable paths against current baseline; check overlap with concurrent tasks; use independently admitted test harness. Work in isolated candidate. Provide structured outcome, evidence and unresolved issues. A work package is not marked complete simply because Codex exits successfully.

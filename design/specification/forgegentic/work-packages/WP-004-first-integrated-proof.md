---
{
  "schema_version": 1,
  "id": "WP-004",
  "type": "work_package",
  "title": "First integrated self-build proof",
  "revision": 1,
  "status": "proposed",
  "role": "ROLE-INTEG",
  "depends_on": [
    "WP-002",
    "WP-003"
  ],
  "implements": [
    "US-001",
    "US-002",
    "US-013",
    "US-019"
  ],
  "components": [
    "COMP-001",
    "COMP-006",
    "COMP-007",
    "COMP-010"
  ],
  "priority": "P0"
}
---

# First integrated self-build proof

## Implementation
Stable current scheduler dispatches WP-002 and WP-003 in parallel using reviewed native plan; old exact-commit approval may still be needed ONCE PER candidate at bootstrap. Integrate in dedicated Next branch, register modules/CLI spec validate and spec impact subcommands, add integration checks. If current stable lacks multi-task remote publication use local integration only; never bypass existing approval. Capture actual worker overlap, frozen commits, combined verification and demo. Treat initial pilot separately from US-019 full acceptance until mandate/runtime integration complete.

## Exit gate
First real self-built capability demonstrable via CLI or Studio; stable unchanged, independent checks and overlap evidence. No IDE-led feature coding after this gate.

## Execution requirements
Resolve exact writable paths against current baseline; check overlap with concurrent tasks; use independently admitted test harness. Work in isolated candidate. Provide structured outcome, evidence and unresolved issues. A work package is not marked complete simply because Codex exits successfully.

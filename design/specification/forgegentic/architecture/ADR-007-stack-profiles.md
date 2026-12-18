---
{
  "schema_version": 1,
  "id": "ADR-007",
  "type": "architecture_decision",
  "title": "Stack-specific preview, verification and release",
  "revision": 1,
  "status": "proposed",
  "addresses": [
    "US-010",
    "US-011",
    "US-015",
    "US-017",
    "US-018"
  ],
  "priority": "P0"
}
---

# Stack-specific preview, verification and release

## Decision
Trusted profile selects commands, fixtures, toolchain and isolation; start with Forgegentic Rust/React then extend to other stacks. Artifacts are actual rendered preview or API demonstration and committed-build digest.

## Guardrails and trade-offs
Do not assume engine/Cargo.toml or apps/prototype/package.json for arbitrary projects. Do not default to candidate-chosen shell commands with operator authority.

## Status
Proposed for owner approval as part of the engineering mandate. Amend by new reviewed revision, not by silently editing accepted evidence.

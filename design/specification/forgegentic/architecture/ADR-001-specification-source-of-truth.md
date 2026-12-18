---
{
  "schema_version": 1,
  "id": "ADR-001",
  "type": "architecture_decision",
  "title": "Git-versioned specifications, derived graph",
  "revision": 1,
  "status": "proposed",
  "addresses": [
    "US-001",
    "US-002",
    "US-003"
  ],
  "priority": "P0"
}
---

# Git-versioned specifications, derived graph

## Decision
Markdown front matter uses the JSON subset of YAML 1.2 initially so the existing serde_json dependency can parse it. Stable IDs plus content digest are authoritative; links and reverse indexes are derived. SQLite/PostgreSQL serve queries, not competing edits.

## Guardrails and trade-offs
Do not introduce a graph database or a second editable requirements store. Reject unsupported metadata rather than ignoring it.

## Status
Proposed for owner approval as part of the engineering mandate. Amend by new reviewed revision, not by silently editing accepted evidence.

---
{
  "schema_version": 1,
  "id": "US-001",
  "type": "user_story",
  "title": "Versioned specification artifacts",
  "revision": 1,
  "status": "proposed",
  "parent": "EP-001",
  "priority": "P0",
  "depends_on": [],
  "components": [
    "COMP-001"
  ],
  "acceptance_ids": [
    "AC-001-01",
    "AC-001-02"
  ]
}
---

# Versioned specification artifacts

## User story
As a product owner, I can read and edit Markdown with typed metadata that agents can interpret.

## Acceptance criteria
- **AC-001-01** — Parse schema v1 front matter from Markdown; reject duplicate keys, missing required fields, duplicate IDs, unsafe paths and unsupported versions.
- **AC-001-02** — Index IDs independently of filenames; preserve bodies, revisions, hashes and status; invalid edits do not replace the last valid graph.

## Definition of done
Every mandatory criterion has independently verified evidence tied to this revision and the exact candidate/integrated commit. No hidden scope, unresolved critical failures, or unapproved changes to the test contract.
